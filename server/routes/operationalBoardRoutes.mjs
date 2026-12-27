import express from "express";
import {hasBoardEditPermission,hasPersonnelViewPermission,hasPersonnelEditPermission} from "../utils/boardPermissions.mjs";
import {workplaces} from "../services/configWorkplaces.mjs";
import {protectAsyncHandlers} from "../utils/asyncRoute.mjs";
import {createOperationalBoardCommands} from "../services/operationalBoardCommands.mjs";
import {createOperationalResourceCommands} from "../services/operationalResourceCommands.mjs";
import {operationalRead,operationalWrite,actorOf} from "./operationalHttp.mjs";
import {createOperationalMapLinks,projectMapLinks,projectRemovedMapLinks} from "../services/operationalMapLinks.mjs";
import {normalizeResponsibleInput,mergeContact,projectResponsible,readResponsible} from "../utils/tileResponsible.mjs";
import {getContactById,contactVisibilityByIds} from "../services/contactsDb.js";

const httpFail=(message,status)=>Object.assign(Error(message),{status});
const contactIds=responsibles=>[...new Set(responsibles.filter(r=>r?.source==="contact"&&Number.isSafeInteger(r.contactId)).map(r=>r.contactId))];

// Mounted at /api at the common Core cutover, before any legacy route.
// Authorization and post-commit notification are supplied by server.js.
export function createOperationalBoardRoutes({domain,requireAuth,requireBoardEdit,requireFreeUnitsEdit,requireTileContactEdit=requireBoardEdit,onCommitted,
  contacts={get:getContactById,visibility:contactVisibilityByIds}}){
  const router=protectAsyncHandlers(express.Router());
  const board=createOperationalBoardCommands({domain}),resources=createOperationalResourceCommands({domain});
  const links=createOperationalMapLinks({domain});
  const read=project=>[requireAuth,operationalRead(domain,project)];
  // Jede Antwort mit einer Kachel wird je Leser maskiert (Verschieben, Zuweisen, Mannschaft usw.),
  // damit eine nicht freigegebene Kontaktmöglichkeit nie über eine Schreibantwort sichtbar wird.
  const write=(permission,command,requireRevision=false)=>[requireAuth,permission,operationalWrite(async(c,req)=>{
    const result=await command(c,req);
    if(result?.card&&Object.hasOwn(result.card,"responsible"))result.card=maskCard(result.card,await visibilityFor([result.card.responsible],req));
    if(result?.board?.columns)await maskBoard(result.board,req);
    return result;
  },{onCommitted,requireRevision,echoScope:true})];
  // Kontaktsichtbarkeit je Leser gebündelt in einer Config-Abfrage (keine N+1). Ist die
  // Kontaktdatenbank nicht erreichbar, bleibt das Board lesbar; Kontaktmöglichkeiten aus der
  // Kontaktdatenbank werden dann vorsichtshalber verborgen.
  async function visibilityFor(responsibles,req){
    const ids=contactIds(responsibles);
    if(!ids.length)return new Map();
    try{return await contacts.visibility(ids,{roleIds:actorOf(req).roles});}catch{return null;}
  }
  const maskCard=(card,visibility)=>card&&Object.hasOwn(card,"responsible")?{...card,responsible:projectResponsible(card.responsible,visibility)}:card;
  async function maskBoard(body,req){
    const cards=Object.values(body.columns).flatMap(c=>c.items);
    const visibility=await visibilityFor(cards.map(c=>c.responsible),req);
    for(const column of Object.values(body.columns))column.items=column.items.map(card=>maskCard(card,visibility));
    return body;
  }
  // Auswahl aus der Kontaktdatenbank: Kontakt muss für den Bearbeiter sichtbar sein; Name, Funktion und
  // gewählte Kontaktmöglichkeit werden aus dem Stammsatz übernommen (keine erfundenen Werte).
  async function withResponsible(c,req){
    if(!Object.hasOwn(c.payload??{},"responsible"))return c;
    const input=normalizeResponsibleInput(c.payload.responsible);
    if(input?.source!=="contact")return {...c,payload:{...c.payload,responsible:input}};
    let contact;
    try{contact=await contacts.get(input.contactId,{roleIds:actorOf(req).roles});}
    catch(error){if(error?.code==="EINFO_DATABASE_UNAVAILABLE")throw httpFail("Kontaktdatenbank nicht erreichbar",503);throw error;}
    return {...c,payload:{...c.payload,responsible:mergeContact(input,contact)}};
  }
  const cardCommand=command=>async(c,req)=>command(await withResponsible(c,req),req);
  router.get("/board",...read(async(r,_state,req)=>maskBoard(await r.board(),req)));
  // Lagekarte-Verknüpfung (AP2/AP3): Lesemodell mit Geometrie, Verknüpfen, Grenze ändern, Aufheben.
  router.get("/lagekarte/links",...read(async(r,_state,req)=>{
    const rows=await r.incidents.list();
    const visibility=await visibilityFor(rows.map(row=>readResponsible(row.details)),req);
    return {links:projectMapLinks(rows,{contactVisibility:visibility}),removed:projectRemovedMapLinks(rows),canEdit:await hasBoardEditPermission(req.user).catch(()=>false)};
  }));
  router.post("/lagekarte/links",...write(requireBoardEdit,cardCommand(c=>links.link({...c,id:c.payload.incidentId})),true));
  router.patch("/lagekarte/links/:lid",...write(requireBoardEdit,cardCommand((c,req)=>links.updateGeometry({...c,lid:req.params.lid}))));
  router.delete("/lagekarte/links/:lid",...write(requireBoardEdit,cardCommand((c,req)=>links.unlink({...c,lid:req.params.lid,removeDrawing:c.payload?.removeDrawing??false}))));
  router.get("/vehicles",...read(async(r,_state,req)=>(await r.resourceView({includeDeployment:await hasPersonnelViewPermission(req.user)})).vehicles));
  router.get("/gps",...read(async r=>(await r.resources.list()).filter(v=>v.position_channel==="gps"&&v.latitude!=null&&v.longitude!=null)
    .map(v=>({realname:`${v.unit_label} ${v.organization_label}`,lat:v.latitude,lng:v.longitude}))));
  router.get("/groups/availability",...read(async r=>({availability:(await r.resourceView()).availability})));
  router.get("/groups/alerted",...read(async r=>({alerted:(await r.resourceView()).alerted})));
  router.post("/cards",...write(requireBoardEdit,cardCommand(c=>board.create(c))));
  router.post("/cards/:id/move",...write(requireBoardEdit,(c,req)=>board.move({...c,id:req.params.id,
    from:c.payload.from,to:c.payload.to,toIndex:c.payload.toIndex}),true));
  router.post("/cards/:id/assign",...write(requireFreeUnitsEdit,(c,req)=>board.assign({...c,id:req.params.id,personnelOnly:req.s1ResourceOnly===true}),true));
  router.post("/cards/:id/assign-fire-brigade",...write(requireFreeUnitsEdit,(c,req)=>board.assign({...c,id:req.params.id,group:true,personnelOnly:req.s1ResourceOnly===true}),true));
  router.post("/cards/:id/unassign",...write(requireFreeUnitsEdit,(c,req)=>board.unassign({...c,id:req.params.id,personnelOnly:req.s1ResourceOnly===true}),true));
  router.patch("/cards/:id/personnel",...write(requireFreeUnitsEdit,(c,req)=>board.edit({...c,id:req.params.id,personnelOnly:req.s1ResourceOnly===true,
    payload:{manualPersonnel:c.payload.manualPersonnel??null}}),true));
  router.patch("/cards/:id/responsible",...write(requireTileContactEdit,async(c,req)=>{
    if(!Object.hasOwn(c.payload,"responsible"))throw httpFail("responsible erforderlich",400);
    if(Object.keys(c.payload).some(k=>k!=="responsible"&&k!=="revision"))throw httpFail("Nur Verantwortlicher / Kontakt darf geändert werden",403);
    const normalized=await withResponsible(c,req);
    return board.edit({...normalized,id:req.params.id,contactOnly:true,payload:{responsible:normalized.payload.responsible}});
  },true));
  router.patch("/cards/:id",...write(requireBoardEdit,cardCommand((c,req)=>board.edit({...c,id:req.params.id})),true));
  router.delete("/cards/erledigt",...write(requireBoardEdit,c=>board.archiveCompleted(c)));
  router.post("/vehicles",...write(requireFreeUnitsEdit,c=>resources.createExtra({...c,cloneSourceId:c.payload.cloneOf||null})));
  router.patch("/vehicles/:id/availability",...write(requireFreeUnitsEdit,(c,req)=>resources.unitAvailability({...c,unitId:req.params.id})));
  router.patch("/groups/:name/crew",...write(requireFreeUnitsEdit,async(c,req)=>{
    if(!c.actor.roles.includes("S1")||!await hasPersonnelEditPermission({role:"S1"}))throw httpFail("Nur S1 mit Personal-Schreibrecht darf die Mannschaftsstärke ändern",403);
    const active=await workplaces.get(req.user);
    if(!active.some(w=>w.id==="S1"&&w.modules.includes("forces")))throw httpFail("S1-Kräfteverwaltung ist nicht aktiviert",403);
    return resources.brigadeCrew({...c,organization:req.params.name});
  }));
  router.patch("/groups/:name/availability",...write(requireFreeUnitsEdit,(c,req)=>resources.groupAvailability({...c,organization:req.params.name})));
  router.patch("/vehicles/:id/position",...write(requireBoardEdit,(c,req)=>resources.position({...c,unitId:req.params.id})));
  router.delete("/vehicles/:id/position",...write(requireBoardEdit,(c,req)=>resources.position({...c,unitId:req.params.id,clear:true})));
  return router;
}
