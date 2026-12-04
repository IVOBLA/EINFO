import express from "express";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {createOperationalBoardCommands} from "../services/operationalBoardCommands.mjs";
import {createOperationalResourceCommands} from "../services/operationalResourceCommands.mjs";
import {operationalRead,operationalWrite} from "./operationalHttp.mjs";

// Mounted at /api at the common Core cutover, before any legacy route.
// Authorization and post-commit notification are supplied by server.js.
export function createOperationalBoardRoutes({domain,requireAuth,requireBoardEdit,requireFreeUnitsEdit,onCommitted}){
  const router=protectAsyncHandlers(express.Router());
  const board=createOperationalBoardCommands({domain}),resources=createOperationalResourceCommands({domain});
  const read=project=>[requireAuth,operationalRead(domain,project)];
  const write=(permission,command,requireRevision=false)=>[requireAuth,permission,operationalWrite(command,{onCommitted,requireRevision,echoScope:true})];
  router.get("/board",...read(r=>r.board()));
  router.get("/vehicles",...read(async r=>(await r.resourceView()).vehicles));
  router.get("/gps",...read(async r=>(await r.resources.list()).filter(v=>v.position_channel==="gps"&&v.latitude!=null&&v.longitude!=null)
    .map(v=>({realname:`${v.unit_label} ${v.organization_label}`,lat:v.latitude,lng:v.longitude}))));
  router.get("/groups/availability",...read(async r=>({availability:(await r.resourceView()).availability})));
  router.get("/groups/alerted",...read(async r=>({alerted:(await r.resourceView()).alerted})));
  router.post("/cards",...write(requireBoardEdit,c=>board.create(c)));
  router.post("/cards/:id/move",...write(requireBoardEdit,(c,req)=>board.move({...c,id:req.params.id,
    from:c.payload.from,to:c.payload.to,toIndex:c.payload.toIndex}),true));
  router.post("/cards/:id/assign",...write(requireBoardEdit,(c,req)=>board.assign({...c,id:req.params.id}),true));
  router.post("/cards/:id/assign-fire-brigade",...write(requireBoardEdit,(c,req)=>board.assign({...c,id:req.params.id,group:true}),true));
  router.post("/cards/:id/unassign",...write(requireBoardEdit,(c,req)=>board.unassign({...c,id:req.params.id}),true));
  router.patch("/cards/:id/personnel",...write(requireBoardEdit,(c,req)=>board.edit({...c,id:req.params.id,
    payload:{manualPersonnel:c.payload.manualPersonnel??null}}),true));
  router.patch("/cards/:id",...write(requireBoardEdit,(c,req)=>board.edit({...c,id:req.params.id}),true));
  router.delete("/cards/erledigt",...write(requireBoardEdit,c=>board.archiveCompleted(c)));
  router.post("/vehicles",...write(requireFreeUnitsEdit,c=>resources.createExtra({...c,cloneSourceId:c.payload.cloneOf||null})));
  router.patch("/vehicles/:id/availability",...write(requireFreeUnitsEdit,(c,req)=>resources.unitAvailability({...c,unitId:req.params.id})));
  router.patch("/groups/:name/availability",...write(requireFreeUnitsEdit,(c,req)=>resources.groupAvailability({...c,organization:req.params.name})));
  router.patch("/vehicles/:id/position",...write(requireBoardEdit,(c,req)=>resources.position({...c,unitId:req.params.id})));
  router.delete("/vehicles/:id/position",...write(requireBoardEdit,(c,req)=>resources.position({...c,unitId:req.params.id,clear:true})));
  return router;
}
