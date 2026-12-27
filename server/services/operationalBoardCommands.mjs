// Existing card HTTP contract on the immutable, SQL-backed workspace.
// Authentication, Config catalog validation and notifications belong to
// the caller; no JSON side effects or unverified scope changes here.
import {randomUUID} from "node:crypto";
import {isDeepStrictEqual} from "node:util";
import {personnelAssignmentTarget} from "../utils/personnelAreas.mjs";
import {cardKind} from "../utils/boardResources.mjs";
import {normalizeResponsibleInput} from "../utils/tileResponsible.mjs";
import {prepareMapLink,mapLinkConflict} from "./operationalMapLinks.mjs";
import {incidentIdForLink} from "../utils/mapGeometry.mjs";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const has=(o,k)=>Object.hasOwn(o,k);
const text=value=>typeof value==="string"?value.trim():"";
const columns=new Set(["neu","in-bearbeitung","erledigt"]);
function column(value){
  if(!columns.has(value))throw fail("Spalte ungültig");
  return value;
}
function position(value){
  const n=Number(value??0);
  if(!Number.isSafeInteger(n)||n<0||n>2147483647)throw fail("Position ungültig");
  return n;
}
function coordinate(value,limit){
  if(value==null||value==="")return null;
  const n=Number(value);
  if(!Number.isFinite(n)||Math.abs(n)>limit)throw fail("Koordinaten ungültig");
  return n;
}
function coordinates(payload,old={latitude:null,longitude:null}){
  const lat=has(payload,"latitude")||has(payload,"lat")?coordinate(payload.latitude??payload.lat,90):old.latitude;
  const lon=has(payload,"longitude")||has(payload,"lng")?coordinate(payload.longitude??payload.lng,180):old.longitude;
  if((lat===null)!==(lon===null))throw fail("Koordinatenpaar unvollständig");
  return {latitude:lat,longitude:lon};
}
function date(value){
  if(value==null||value==="")return null;
  const d=new Date(value);
  if(!Number.isFinite(d.getTime()))throw fail("Einsatzzeit ungültig");
  return d.toISOString();
}
function kind(payload,old){
  if(has(payload,"cardKind")){
    if(!["incident","section","area"].includes(payload.cardKind))throw fail("Ungültige Kachelart");
    return payload.cardKind;
  }
  if(old&&!has(payload,"isArea"))return old;
  if(old&&Boolean(payload.isArea)===(old!=="incident"))return old;
  return cardKind(payload);
}
function personnel(value){
  if(value==null||value==="")return null;
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<0||n>2147483647)throw fail("Mannschaftsstärke ungültig");
  return n;
}
function color(value){
  const v=text(value).toLowerCase();
  return /^#[0-9a-f]{6}$/.test(v)?v:/^#[0-9a-f]{3}$/.test(v)?"#"+[...v.slice(1)].map(c=>c+c).join(""):"#2563eb";
}
export function incidentInputFromRow(row){
  return {title:row.title,columnId:row.column_id,sortOrder:row.sort_order,incidentType:row.incident_type,address:row.address,
    latitude:row.latitude,longitude:row.longitude,description:row.description,notes:row.notes,details:row.details??{},
    cardKind:row.card_kind,areaCardId:row.area_card_id,manualPersonnel:row.manual_personnel,
    areaColor:row.section_color??row.independent_area_color};
}
function revision(row,expectedRevision){
  if(expectedRevision!=null&&row.revision!==expectedRevision)throw fail("Einsatzstelle wurde bereits geändert",409);
}
export function createOperationalBoardCommands({domain}){
  async function create({scope,actor,payload={},origin="manual",id=randomUUID()}){
    const title=text(payload.title).replace(/^T\d+\s*,?\s*/i,"").trim();
    if(!title)throw fail("Titel erforderlich");
    const cardKind=kind(payload),columnId=column(payload.columnId??"neu");
    const responsible=has(payload,"responsible")?normalizeResponsibleInput(payload.responsible):null;
    // Anlage aus der Lagekarte: Geometrie prüfen; die Kachel-ID wird aus der Verknüpfungs-ID
    // abgeleitet, damit Mehrfachklick oder Netzwiederholung dieselbe Kachel liefern (keine Duplikate).
    const link=payload.mapLink!=null?prepareMapLink(payload.mapLink,cardKind):null;
    if(link)id=incidentIdForLink(link.lid);
    const coords=coordinates(payload);
    const location=text(payload.location)||null;
    const details={ort:text(payload.ort),externalId:text(payload.externalId),alerted:text(payload.alerted),timestamp:date(payload.timestamp),updated:date(payload.updated)};
    if(responsible)details.responsible=responsible;
    if(link){
      // Position aus der Fläche nur, wenn weder Koordinaten noch Adresse angegeben wurden.
      const derive=coords.latitude===null&&!location;
      if(derive)Object.assign(coords,link.point);
      details.mapLink={...link.stored,...(derive?{pointFromMap:true}:{})};
    }
    try{
      return await domain.atomic({scope,board:true},async tx=>{
        if(link){
          const other=await tx.incidents.findByMapLink({lid:link.lid});
          if(other&&other.id!==id)throw fail("Diese Zeichnung ist bereits mit einer anderen Kachel verknüpft",409);
        }
        await tx.incidents.create({id,actor,input:{
          title,columnId,sortOrder:position(payload.toIndex),incidentType:cardKind==="incident"?text(payload.typ)||null:null,
          address:location,...coords,description:text(payload.description),notes:text(payload.notes),
          cardKind,areaCardId:cardKind==="section"?null:text(payload.areaCardId)||null,areaColor:cardKind==="incident"?null:color(payload.areaColor),
          manualPersonnel:personnel(payload.manualPersonnel),origin,details,
        }});
        return {ok:true,card:await tx.incidents.item({id}),column:columnId,...(link?{link:{lid:link.lid,incidentId:id,mapRevision:1}}:{})};
      });
    }catch(error){throw mapLinkConflict(error);}
  }
  async function edit({scope,actor,id,payload={},expectedRevision,personnelOnly=false,contactOnly=false}){
    return domain.atomic({scope,board:true},async tx=>{
      const row=await tx.incidents.get({id,...(contactOnly?{includeArchived:true}:{})});
      if(contactOnly&&(row.archived_at||Object.keys(payload).some(k=>k!=="responsible"&&k!=="revision")))throw fail("Keine Berechtigung zur Änderung dieser Kachel",403);
      if(contactOnly&&!has(payload,"responsible"))throw fail("responsible erforderlich");
      revision(row,expectedRevision);
      if(personnelOnly&&(Object.keys(payload).some(key=>key!=="manualPersonnel")||row.column_id==="erledigt"))
        throw fail("Keine Berechtigung zur Änderung dieser Kachel",403);
      const old=incidentInputFromRow(row),input={...old,details:{...old.details}};
      if(contactOnly){
        const responsible=normalizeResponsibleInput(payload.responsible);
        if(responsible)input.details.responsible=responsible;else delete input.details.responsible;
        if(!isDeepStrictEqual(old,input))await tx.incidents.revise({id,actor,expectedRevision:row.revision,input,historyAction:"responsible"});
        return {ok:true,card:await tx.incidents.item({id})};
      }
      if(has(payload,"title")){input.title=text(payload.title);if(!input.title)throw fail("Titel darf nicht leer sein");}
      if(has(payload,"description"))input.description=text(payload.description);
      if(has(payload,"notes"))input.notes=text(payload.notes);
      if(has(payload,"location")){input.address=text(payload.location)||null;delete input.details.location;}
      if(has(payload,"ort"))input.details.ort=text(payload.ort);
      if(has(payload,"typ"))input.incidentType=text(payload.typ)||null;
      Object.assign(input,coordinates(payload,old));
      // Ausdrücklich gesetzte Position/Adresse: die Kachel folgt nicht mehr der verknüpften Fläche.
      const explicitPosition=["latitude","longitude","lat","lng","location"].some(k=>has(payload,k));
      if(explicitPosition&&input.details.mapLink?.pointFromMap){
        const {pointFromMap:_derived,...mapLink}=input.details.mapLink;
        input.details.mapLink=mapLink;
      }
      input.cardKind=kind(payload,old.cardKind);
      if(input.cardKind!=="incident")input.incidentType=null;
      if(input.cardKind==="section")input.areaCardId=null;
      else if(has(payload,"areaCardId"))input.areaCardId=text(payload.areaCardId)||null;
      if(input.cardKind==="incident")input.areaColor=null;
      else if(has(payload,"areaColor")||input.cardKind!==old.cardKind)input.areaColor=color(payload.areaColor??old.areaColor);
      // Verknüpfte Fläche in der Kachelfarbe (z. B. in ESAS gezeichnet) folgt einer neuen Kachelfarbe. Eine in der
      // Lagekarte eigens gewählte Farbe bleibt. Neue Geometrierevision, damit offene Karten den Stil übernehmen.
      const link=input.details.mapLink;
      if(link?.style?.color&&input.areaColor&&input.areaColor!==old.areaColor&&link.style.color===old.areaColor)
        input.details.mapLink={...link,rev:link.rev+1,style:{...link.style,color:input.areaColor,
          ...(link.style.fillColor===old.areaColor?{fillColor:input.areaColor}:{})}};
      if(has(payload,"manualPersonnel"))input.manualPersonnel=personnel(payload.manualPersonnel);
      if(has(payload,"responsible")){
        const responsible=normalizeResponsibleInput(payload.responsible);
        if(responsible)input.details.responsible=responsible;else delete input.details.responsible;
      }
      const onlyResponsible=Object.keys(payload).every(k=>k==="responsible"||k==="revision");
      if(!isDeepStrictEqual(old,input))await tx.incidents.revise({id,actor,expectedRevision:row.revision,input,
        ...(onlyResponsible?{historyAction:"responsible"}:{})});
      return {ok:true,card:await tx.incidents.item({id})};
    });
  }
  async function move({scope,actor,id,from,to,toIndex=0,expectedRevision}){
    return domain.atomic({scope,board:true},async tx=>{
      const row=await tx.incidents.get({id});
      revision(row,expectedRevision);
      await tx.incidents.move({id,actor,expectedRevision:row.revision,fromColumnId:column(from),toColumnId:column(to),toIndex:position(toIndex)});
      return {ok:true,card:await tx.incidents.item({id}),from,to};
    });
  }
  async function assign({scope,actor,id,payload={},group=false,expectedRevision,personnelOnly=false}){
    const unitId=text(payload.vehicleId),groupName=text(payload.groupName),expected=payload.expectedSources??{};
    if(group?!groupName:!unitId)throw fail("Ungültige Zuweisung");
    if(!expected||typeof expected!=="object"||Object.getPrototypeOf(expected)!==Object.prototype)throw fail("Ungültige Quellzuordnung");
    return domain.atomic({scope,board:true},async tx=>{
      const card=await tx.incidents.get({id});
      revision(card,expectedRevision);
      if(personnelOnly&&!personnelAssignmentTarget(card))throw fail("Keine Berechtigung für taktische Zuordnung",403);
      if(card.column_id==="erledigt")throw fail("Erledigte Kachel kann keine Einheiten aufnehmen",409);
      const units=await tx.units.list();
      const selected=units.filter(u=>group?u.organization_label===groupName&&u.origin!=="clone":u.unit_id===unitId);
      if(!selected.length)throw fail("Keine Fahrzeuge gefunden",404);
      // Legacy clients list only actively moved units in expectedSources.
      // Explicit null, if supplied, also guards against a newly assigned unit.
      const sources=[];
      for(const unit of selected){
        const source=unit.incident_id??null,key=unit.unit_id;
        if(source!==id&&(source!==null||has(expected,key))&&expected[key]!==source)
          throw fail("Fahrzeugzuordnung wurde inzwischen geändert",409);
        sources.push([key,source]);
      }
      if(personnelOnly){
        // One batch read inside the locked Core transaction; never trust a
        // client classification or allow removing tactically assigned units.
        const areas=new Map((await tx.incidents.list()).map(row=>[row.id,row]));
        if(sources.some(([,source])=>source!==null&&source!==id&&!personnelAssignmentTarget(areas.get(source))))
          throw fail("Keine Berechtigung zum Abziehen eingesetzter Kräfte",403);
      }
      const result=await tx.units.transfer({actor,unitIds:selected.map(u=>u.unit_id),targetId:id,expectedSources:Object.fromEntries(sources)});
      return {ok:true,card:await tx.incidents.item({id}),changedIds:[...new Set([id,...result.incidentIds])]};
    });
  }
  async function unassign({scope,actor,id,payload={},expectedRevision,personnelOnly=false}){
    const unitId=text(payload.vehicleId);
    if(!unitId)throw fail("Einheit fehlt");
    return domain.atomic({scope,board:true},async tx=>{
      const card=await tx.incidents.get({id});
      revision(card,expectedRevision);
      if(personnelOnly&&!personnelAssignmentTarget(card))throw fail("Keine Berechtigung zum Abziehen eingesetzter Kräfte",403);
      const unit=(await tx.units.list()).find(u=>u.unit_id===unitId);
      if(!unit)throw fail("Einheit nicht gefunden",404);
      if(unit.incident_id!==id)throw fail("Einheitenzuordnung wurde bereits geändert",409);
      await tx.units.transfer({actor,unitIds:[unitId],targetId:null,expectedSources:{[unitId]:id}});
      return {ok:true,card:await tx.incidents.item({id})};
    });
  }
  async function archiveCompleted({scope,actor}){
    return domain.atomic({scope,board:true},async tx=>({ok:true,...await tx.incidents.archive({actor,completedOnly:true})}));
  }
  return Object.freeze({create,edit,move,assign,unassign,archiveCompleted});
}
