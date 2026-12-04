import express from "express";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {canonicalRoleId} from "../utils/protocolTaskRules.mjs";
import {createOperationalTaskCommands} from "../services/operationalTaskCommands.mjs";
import {projectOperationalProtocolRow} from "../services/operationalProtocolProjection.mjs";
import {operationalRead,operationalWrite} from "./operationalHttp.mjs";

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
export function createOperationalTaskRoutes({domain,requireAuth,targetRoleOrSend,requireAufgabenEdit,userRoleFromReq,isPrimaryOnline,getDefaultDueMinutes,onCommitted}){
  const router=protectAsyncHandlers(express.Router());
  const tasks=createOperationalTaskCommands({domain,getDefaultDueMinutes});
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
  router.delete("/:role/:id",...write((c,req)=>{
    if(roleKey(req.params.role)!==roleKey(c.roleId))throw fail("Rollenboard stimmt nicht überein",403);
    return tasks.remove({...c,taskId:req.params.id});
  },true));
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
