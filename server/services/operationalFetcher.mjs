// Both feed kinds use the exact scope captured before remote acquisition.
// Raw provider payloads are inputs, never an operative persistence mirror.
import {randomUUID} from "node:crypto";
import {mapIncomingItemToCardFields,applyIncomingFieldsToCard,extractAlertedGroupsFromItem,normalizeGroupNameForAlert} from "../utils/fetcherInput.mjs";
import {projectOperationalCard} from "./operationalBoardProjection.mjs";
import {isDeepStrictEqual} from "node:util";
const fail=(message,status=400)=>Object.assign(Error(message),{status});
const actor={id:"system:fetcher",label:"EinsatzInfo"};
const norm=value=>String(value??"").trim().toLowerCase();
function coords(lat,lon){
  return lat!=null&&lon!=null&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180?{latitude:lat,longitude:lon}:{latitude:null,longitude:null};
}
const validDate=value=>value&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;
function feedTimestamp(value){
  if(typeof value!=="string"||!value)throw fail("Feed-Zeitpunkt ungültig");
  const at=new Date(value);
  if(!Number.isFinite(at.getTime())||at.getTime()>Date.now()+60000)throw fail("Feed-Zeitpunkt ungültig");
  return at;
}
function details(card,old={}){
  return {...old,ort:card.ort??"",externalId:card.externalId??"",alerted:card.alerted??"",location:typeof card.location==="string"?card.location:"",timestamp:validDate(card.timestamp),updated:validDate(card.updated)};
}
export function createOperationalFetcher({domain}){
  async function incidents({scope,items,recordedAt}){
    if(!Array.isArray(items)||items.length>10000)throw fail("Einsatz-Feed ungültig");
    const at=feedTimestamp(recordedAt);
    return domain.atomic({scope,board:true},async tx=>{
      if(!await tx.resources.acceptFeedSnapshot({kind:"incidents",recordedAt:at,actor}))return {ok:true,created:0,updated:0,skipped:0,stale:true,createdIds:[],weatherCards:[]};
      const rows=await tx.incidents.list({includeArchived:true}),active=rows.filter(r=>!r.archived_at);
      const byExternal=new Map(rows.filter(r=>r.card_kind==="incident"&&r.details?.externalId).map(r=>[r.details.externalId,r]));
      const alerted=new Set(),createdIds=[],weatherCards=[];
      let created=0,updated=0,skipped=0;
      for(const item of items){
        const m=mapIncomingItemToCardFields(item);
        Object.assign(m,coords(item?.latitude==null?null:m.latitude,item?.longitude==null?null:m.longitude));m.updated=validDate(m.updated);m.timestamp=validDate(m.timestamp);
        let row=byExternal.get(m.externalId);
        if(!row||row.column_id!=="erledigt"&&!row.archived_at)
          for(const group of extractAlertedGroupsFromItem(item))alerted.add(group);
        if(!m.externalId||row?.archived_at){skipped++;continue;}
        // Match only incident cards, not an unrelated section or area.
        if(!row&&m.latitude!=null)row=active.find(r=>r.card_kind==="incident"&&r.column_id!=="erledigt"&&r.latitude!=null&&r.longitude!=null&&
          Math.abs(r.latitude-m.latitude)<=1e-6&&Math.abs(r.longitude-m.longitude)<=1e-6);
        if(row){
          const card=projectOperationalCard(row);
          if(m.updated&&card.updated&&Date.parse(m.updated)<Date.parse(card.updated))continue;
          const changed=applyIncomingFieldsToCard(card,m);
          if(!card.externalId)card.externalId=m.externalId;
          else if(!changed)continue;
          const locked=await tx.incidents.get({id:row.id});
          const input={title:card.content||"(ohne Titel)",columnId:row.column_id,sortOrder:locked.sort_order,
            incidentType:card.typ||null,address:card.location||null,...coords(card.latitude,card.longitude),
            description:card.description||"",notes:row.notes,details:details(card,row.details),cardKind:row.card_kind,
            areaCardId:row.area_card_id,areaColor:locked.section_color??locked.independent_area_color,manualPersonnel:row.manual_personnel};
          const revised=await tx.incidents.revise({id:row.id,actor,expectedRevision:locked.revision,input});
          const fresh={...row,...revised};
          const index=active.indexOf(row);
          if(index!==-1)active[index]=fresh;
          byExternal.set(m.externalId,fresh);
          updated++;continue;
        }
        const id=randomUUID(),input={title:m.content||"(ohne Titel)",columnId:"neu",sortOrder:0,
          incidentType:m.typ||null,address:typeof m.location==="string"?m.location||null:null,
          ...coords(m.latitude,m.longitude),description:typeof m.description==="string"?m.description:"",origin:"import",details:details(m)};
        await tx.incidents.create({id,actor,input});
        const rowNew=(await tx.incidents.list({incidentId:id})).find(r=>r.id===id);
        active.unshift(rowNew);byExternal.set(m.externalId,rowNew);
        createdIds.push(id);weatherCards.push(projectOperationalCard(rowNew));created++;
      }
      const groups=await tx.resources.groups();
      const changes=groups.flatMap(group=>{
        const next=alerted.has(normalizeGroupNameForAlert(group.organization_label));
        return group.alerted===next?[]:[{organization:group.organization_label,alerted:next}];
      });
      if(changes.length)await tx.resources.setGroupAlerts({changes,actor});
      return {ok:true,created,createdIds,updated,skipped,weatherCards};
    });
  }
  async function gps({scope,items,recordedAt}){
    if(!Array.isArray(items)||items.length>10000)throw fail("GPS-Feed ungültig");
    const at=feedTimestamp(recordedAt);
    const indexed=new Map();
    for(const item of items){
      if(!item?.realname||item.lat==null||item.lng==null)continue;
      const p=coords(Number(item.lat),Number(item.lng));
      if(p.latitude!=null)indexed.set(norm(item.realname),p);
    }
    return domain.atomic({scope,board:true},async tx=>{
      const units=await tx.units.list();
      const positions=units.filter(u=>u.origin!=="clone").flatMap(u=>{
        const p=indexed.get(norm(u.unit_label+" "+u.organization_label));
        return p?[{unitId:u.unit_id,lat:p.latitude,lon:p.longitude}]:[];
      });
      return {ok:true,...await tx.resources.recordGpsBatch({actor,positions,recordedAt:at})};
    });
  }
  return Object.freeze({incidents,gps});
}
