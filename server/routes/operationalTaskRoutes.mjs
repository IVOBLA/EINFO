import express from "express";
import multer from "multer";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import fsp from "node:fs/promises";
import {pipeline} from "node:stream/promises";
import {randomUUID} from "node:crypto";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {canonicalRoleId} from "../utils/protocolTaskRules.mjs";
import {createOperationalTaskCommands} from "../services/operationalTaskCommands.mjs";
import {projectOperationalProtocolRow} from "../services/operationalProtocolProjection.mjs";
import {operationalRead,operationalWrite,expectedScope,scopeOf,actorOf} from "./operationalHttp.mjs";

const fail=(message,status=400)=>Object.assign(Error(message),{status});
const roleKey=value=>canonicalRoleId(value)||String(value??"").trim().toUpperCase();
export function taskProtocolOptions(entries,task,role){
  const accepted=new Set([roleKey(role)]);
  if(accepted.has("LTSTB")||accepted.has("LTSTBSTV")){accepted.add("LTSTB");accepted.add("LTSTBSTV");}
  const excluded=new Set([...(task?.linkedProtocolNrs??[]),task?.originProtocolNr].filter(v=>v!=null).map(String));
  return entries.filter(e=>!excluded.has(String(e.nr))&&
    [...(e.ergehtAn??[]),...(e.massnahmen??[]).map(m=>m.verantwortlich)].some(r=>accepted.has(roleKey(r))))
    .map(e=>({nr:String(e.nr),title:e.betreff??null,information:e.information??null,infoTyp:e.infoTyp??null,
      datum:e.datum??null,zeit:e.zeit??null,anvon:e.anvon??null})).sort((a,b)=>Number(b.nr)-Number(a.nr));
}
// Existing /api/aufgaben contracts; role selection and permission policy
// are injected from the application's shared role checks, not body roles.
export function createOperationalTaskRoutes({domain,requireAuth,targetRoleOrSend,requireAufgabenEdit,userRoleFromReq,isPrimaryOnline,getDefaultDueMinutes,checklist,onCommitted}){
  const router=protectAsyncHandlers(express.Router());
  const tasks=createOperationalTaskCommands({domain,getDefaultDueMinutes,checklist});
  const select=async(req,res,next)=>{
    const role=await targetRoleOrSend(req,res);
    if(role){req.operationalTaskRole=role;return next();}
  };
  const edit=async(req,res,next)=>{
    if(await requireAufgabenEdit(req,res))next();
  };
  const read=project=>[requireAuth,select,operationalRead(domain,(r,s,req)=>project(r,s,req,req.operationalTaskRole))];
  const write=(command,requireRevision=false)=>[requireAuth,select,edit,operationalWrite((c,req)=>command({...c,roleId:req.operationalTaskRole},req),{onCommitted,requireRevision,echoScope:true})];
  router.get("/config",requireAuth,select,async(_req,res)=>res.json({defaultDueOffsetMinutes:await getDefaultDueMinutes()}));
  router.get("/",...read(async(r,_s,_req,role)=>(await r.taskBoards({roleIds:[role]}))[role]));
  router.get("/protocols",...read(async(r,s,req,role)=>{
    const [rows,boards]=await Promise.all([r.protocol.list(),req.query.taskId?r.taskBoards({roleIds:[role]}):null]);
    const task=boards?.[role]?.items.find(x=>x.id===req.query.taskId);
    return {items:taskProtocolOptions(rows.map(row=>projectOperationalProtocolRow(row,s)),task,role)};
  }));
  router.post("/",...write(c=>tasks.create(c)));
  router.post("/reorder",...write(c=>{
    const {id,itemId,cardId,toStatus,status,to,columnId,beforeId,previousId}=c.payload;
    const taskId=id??itemId??cardId,target=toStatus??status??to??columnId;
    if(!taskId||!target)throw fail("id oder toStatus fehlt");
    return tasks.reorder({...c,taskId,toStatus:target,beforeId:beforeId??previousId??null});
  },true));
  router.post("/ensure",requireAuth,async(req,res,next)=>{
    const role=userRoleFromReq(req);
    if(!role)return res.status(401).json({error:"unauthorized (no role)"});
    if(!["LTSTB","LTSTBSTV"].includes(role)&&!(role==="S3"&&!await isPrimaryOnline(["LTSTB","LTSTBSTV"])))
      return res.status(403).json({error:"forbidden (role)"});
    if(await requireAufgabenEdit(req,res))next();
  },operationalWrite(c=>{
    const roleId=canonicalRoleId(c.payload.roleId);
    if(!roleId||!c.payload.protoNr)throw fail("protoNr and roleId required");
    return tasks.ensure({...c,roleId});
  },{onCommitted}));
  // Preserve the existing attachment URL and role authorization. File
  // visibility is based on SQL references, not directory contents.
  const fileRole=async(req,res,next)=>{
    const selected=Object.create(req);
    Object.defineProperty(selected,"query",{value:{...req.query,role:req.params.role}});
    const role=await targetRoleOrSend(selected,res);
    if(role&&roleKey(role)===roleKey(req.params.role)){
      req.operationalTaskRole=role;next();
    }else if(role)res.status(403).json({error:"Rollenboard stimmt nicht überein"});
  };
  const fileEdit=async(req,res,next)=>{if(await requireAufgabenEdit(req,res,req.operationalTaskRole))next();};
  const parent=req=>({kind:"task",id:req.params.taskId});
  const checkScope=(expected,state)=>{
    const actual=scopeOf(state);
    if(expected.id!==actual.id||expected.generation!==actual.generation)throw fail("Arbeitsbereich oder Startgeneration veraltet",409);
  };
  const checkRead=async(req,r,s,scope)=>{
    checkScope(scope,s);
    if(!(await r.tasks.listByRoles({roleIds:[req.operationalTaskRole],taskId:req.params.taskId})).length)throw fail("Aufgabe nicht gefunden",404);
  };
  const descriptor=row=>({id:row.id,name:row.original_name,size:row.byte_count,mtimeMs:new Date(row.created_at).getTime(),version:row.version});
  router.get("/:role/:taskId/files",requireAuth,fileRole,operationalRead(domain,async(r,s,req)=>{
    await checkRead(req,r,s,expectedScope(req));
    return (await r.payloads.list({parent:parent(req)})).map(descriptor);
  }));
  router.get("/:role/:taskId/files/:fileId",requireAuth,fileRole,async(req,res)=>{
    const scope=expectedScope({get:()=>req.query.coreScope});
    const opened=await domain.snapshot(async(s,r)=>{
      if(!r)throw fail("Arbeitsbereich fehlt",503);
      await checkRead(req,r,s,scope);
      const p=parent(req),rows=await r.payloads.list({parent:p});
      if(!rows.some(row=>row.id===req.params.fileId))throw fail("Datei nicht gefunden",404);
      return r.payloads.openVerified({parent:p,id:req.params.fileId});
    });
    try{
      res.set("X-Content-Type-Options","nosniff");
      res.attachment(opened.ref.original_name).type("application/octet-stream");
      await pipeline(opened.handle.createReadStream({start:0,autoClose:false}),res);
    }finally{await opened.handle.close().catch(()=>{});}
  });
  async function mutateFile(req,work){
    const scope=expectedScope(req),actor=actorOf(req),roleId=req.operationalTaskRole;
    const raw=req.get("X-EINFO-Task-Revision");
    if(typeof raw!=="string"||!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw)))throw fail("Aufgabenrevision erforderlich",428);
    const result=await domain.atomic({scope,roleIds:[roleId]},async tx=>{
      const task=await tx.tasks.get({roleId,taskId:req.params.taskId});
      if(task.revision!==Number(raw))throw fail("Aufgabe wurde bereits geändert",409);
      return work(tx.payloads,parent(req),actor);
    });
    try{await onCommitted?.({scope,actor,result,req});}catch(e){console.warn("[core task file notification]",e.message);}
    return result;
  }
  // A private temporary directory per request; upload staging is never
  // visible to application readers and always removed, also on failure.
  router.post("/:role/:taskId/files",requireAuth,fileRole,fileEdit,async(req,res)=>{
    expectedScope(req);
    const temp=await fsp.mkdtemp(path.join(os.tmpdir(),"einfo-task-upload-"));
    try{
      await new Promise((resolve,reject)=>multer({dest:temp,limits:{fileSize:50*1024*1024,files:10,fields:1,fieldSize:8192}}).array("files",10)(req,res,e=>e?reject(e):resolve()));
      if(!req.files?.length)throw fail("Keine Datei");
      let expected;
      try{expected=JSON.parse(req.body.expectedFiles);}catch{throw fail("Dateiversionen erforderlich",428);}
      if(!Array.isArray(expected)||expected.length!==req.files.length||expected.some(x=>x!==null&&typeof x!=="string"))throw fail("Dateiversionen ungültig");
      const uploaded=await mutateFile(req,async(payloads,p,actor)=>{
        const latest=new Map((await payloads.list({parent:p})).map(row=>[row.original_name,row.id]));
        const result=[];
        for(const [index,file] of req.files.entries()){
          const name=Buffer.from(file.originalname,"latin1").toString("utf8");
          if((latest.get(name)??null)!==expected[index])throw fail("Dateiversion wurde bereits geändert",409);
          const row=await payloads.publish({parent:p,originalName:name,source:fs.createReadStream(file.path),
            requestId:randomUUID(),previousId:latest.get(name)??null,actor,roleId:req.operationalTaskRole});
          latest.set(name,row.id);result.push(descriptor(row));
        }
        return result;
      });
      res.json({ok:true,uploaded});
    }catch(e){if(e instanceof multer.MulterError)e.status=e.code==="LIMIT_FILE_SIZE"?413:400;throw e;}
    finally{await fsp.rm(temp,{recursive:true,force:true});}
  });
  router.delete("/:role/:taskId/files/:fileId",requireAuth,fileRole,fileEdit,async(req,res)=>{
    await mutateFile(req,(payloads,p,actor)=>payloads.remove({parent:p,id:req.params.fileId,actor,roleId:req.operationalTaskRole}));
    res.json({ok:true});
  });
  router.delete("/:role/:id",...write((c,req)=>{
    if(roleKey(req.params.role)!==roleKey(c.roleId))throw fail("Rollenboard stimmt nicht überein",403);
    return tasks.remove({...c,taskId:req.params.id});
  },true));
  router.post("/:id/stop-repeat",requireAuth,async(req,res,next)=>{
    const actor=actorOf(req),leader=actor.roles.some(role=>["LTSTB","LTSTBSTV"].includes(role));
    if(leader){
      const role=roleKey(req.query.role??req.body?.role??userRoleFromReq(req));
      if(!["S1","S2","S3","S4","S5","S6","LTSTB","LTSTBSTV","EL"].includes(role))throw fail("Ungültige Stabsrolle");
      req.operationalTaskRole=role;return next();
    }
    const role=await targetRoleOrSend(req,res);
    if(role&&await requireAufgabenEdit(req,res,role)){req.operationalTaskRole=role;next();}
  },operationalWrite((c,req)=>tasks.stopRepeat({...c,roleId:req.operationalTaskRole,taskId:req.params.id}),{onCommitted,requireRevision:true,echoScope:true}));
  router.post("/:id/edit",...write((c,req)=>tasks.edit({...c,taskId:req.params.id}),true));
  router.post("/:id/status",...write((c,req)=>{
    const toStatus=c.payload.status??c.payload.toStatus??c.payload.columnId??c.payload.to;
    if(!toStatus)throw fail("id oder status fehlt");
    return tasks.changeStatus({...c,taskId:req.params.id,toStatus});
  },true));
  router.use((err,_req,res,next)=>{
    if(err.taskStatus)return res.status(409).json({ok:false,error:err.message,status:err.taskStatus});
    next(err);
  });
  return router;
}
