// Lagekarte-Verknüpfung (Arbeitsauftrag 12.12.2026, AP2/AP3).
// Eine Kachel (Einsatzstelle, Einsatzabschnitt, freier Bereich) kann mit genau einem nativen
// Zeichenobjekt der Lagekarte verknüpft sein. Die Verknüpfung liegt in incidents.details.mapLink:
//   {lid, geometry (GeoJSON EPSG:4326), hash, style, rev, pointFromMap}
// - lid: zufällige UUID der Zeichnung (options.esasLink.lid in der Lagekarte), nie die Kachel-ID
// - rev: eigene Geometrierevision, damit gleichzeitige Grenzänderungen erkannt werden (409)
// - pointFromMap: Kachelposition wurde aus der Fläche abgeleitet und darf ihr folgen; eine vom
//   Benutzer gesetzte Position oder Adresse wird nie überschrieben.
// Fachliche Felder (Bezeichnung, Status, Kräfte) bleiben ausschließlich in ESAS führend.
import {normalizeMapGeometry,normalizeMapStyle,normalizeLinkId} from "../utils/mapGeometry.mjs";
import {incidentInputFromRow} from "./operationalBoardCommands.mjs";
import {readResponsible,projectResponsible} from "../utils/tileResponsible.mjs";

const fail=(message,status=400)=>Object.assign(Error(message),{status});
const LINK_INDEX="incidents_map_link_lid_idx";

/** Welche Geometrie passt zu welcher Kachelart (Abschnitt = immer Fläche). */
export function geometryRules(cardKind){
  return cardKind==="section"?{allowPoint:false,allowArea:true}:{allowPoint:true,allowArea:true};
}
/** Eingabe aus der Lagekarte prüfen und speicherfertig machen. */
export function prepareMapLink(raw,cardKind){
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw fail("Lagekarte-Verknüpfung ungültig");
  const lid=normalizeLinkId(raw.lid);
  const g=normalizeMapGeometry(raw.geometry,geometryRules(cardKind));
  return {lid,point:g.point,stored:{lid,geometry:g.geometry,hash:g.hash,style:normalizeMapStyle(raw.style),rev:1}};
}
export function readMapLink(details){
  const m=details?.mapLink;
  if(!m||typeof m!=="object"||typeof m.lid!=="string"||!m.geometry||!Number.isSafeInteger(m.rev))return null;
  return m;
}
// In ESAS entfernte Flächen: Lagekarten, die erst später öffnen, nehmen die alte Zeichnung ebenfalls heraus.
const MAX_REMOVED=20;
const removedMapLinks=details=>Array.isArray(details?.removedMapLinks)?details.removedMapLinks.filter(lid=>typeof lid==="string"):[];
export const projectRemovedMapLinks=rows=>rows.flatMap(row=>removedMapLinks(row.details));
/** Eindeutigkeitsverletzung des Verknüpfungsindex verständlich melden. */
export function mapLinkConflict(error){
  if(error?.code==="23505"&&(error.constraint===LINK_INDEX||String(error.message).includes(LINK_INDEX)))
    return fail("Diese Zeichnung ist bereits mit einer anderen Kachel verknüpft",409);
  return error;
}
const hasPosition=input=>input.latitude!=null&&input.longitude!=null;
const hasAddress=input=>Boolean(input.address&&String(input.address).trim());

export function createOperationalMapLinks({domain}){
  async function guarded(work){
    try{return await work();}catch(error){throw mapLinkConflict(error);}
  }
  // Bestehende Kachel mit einer bereits gezeichneten Geometrie verknüpfen (keine Neuanlage).
  async function link({scope,actor,id,payload={},expectedRevision}){
    return guarded(()=>domain.atomic({scope,board:true},async tx=>{
      const row=await tx.incidents.get({id});
      if(expectedRevision!=null&&row.revision!==expectedRevision)throw fail("Einsatzstelle wurde bereits geändert",409);
      const prepared=prepareMapLink(payload,row.card_kind);
      const current=readMapLink(row.details);
      if(current){
        if(current.lid===prepared.lid)return {ok:true,replayed:true,card:await tx.incidents.item({id}),link:summary(row.id,current)};
        throw fail("Kachel ist bereits mit einer anderen Zeichnung verknüpft",409);
      }
      const other=await tx.incidents.findByMapLink({lid:prepared.lid});
      if(other)throw fail("Diese Zeichnung ist bereits mit einer anderen Kachel verknüpft",409);
      const input=incidentInputFromRow(row);
      const stored={...prepared.stored};
      // Position nur ergänzen, wenn weder Koordinaten noch Adresse vorhanden sind.
      if(!hasPosition(input)&&!hasAddress(input)){Object.assign(input,prepared.point);stored.pointFromMap=true;}
      input.details={...input.details,mapLink:stored};
      await tx.incidents.revise({id,actor,expectedRevision:row.revision,input,historyAction:"map-link"});
      return {ok:true,card:await tx.incidents.item({id}),link:summary(id,stored)};
    }));
  }
  // Verknüpfte Grenze wurde in der Lagekarte bearbeitet.
  async function updateGeometry({scope,actor,lid,payload={}}){
    const linkId=normalizeLinkId(lid);
    const mapRevision=Number(payload.mapRevision);
    if(!Number.isSafeInteger(mapRevision)||mapRevision<1)throw fail("Geometrierevision erforderlich",428);
    return guarded(()=>domain.atomic({scope,board:true},async tx=>{
      const row=await tx.incidents.findByMapLink({lid:linkId});
      if(!row)throw fail("Verknüpfte Kachel nicht gefunden oder archiviert",404);
      const current=readMapLink(row.details);
      if(current.rev!==mapRevision)throw fail("Die Fläche wurde inzwischen von jemand anderem geändert",409);
      const g=normalizeMapGeometry(payload.geometry,geometryRules(row.card_kind));
      const style=payload.style===undefined?current.style:normalizeMapStyle(payload.style);
      if(g.hash===current.hash&&JSON.stringify(style)===JSON.stringify(current.style??{}))
        return {ok:true,unchanged:true,card:await tx.incidents.item({id:row.id}),link:summary(row.id,current)};
      const input=incidentInputFromRow(row);
      const stored={...current,geometry:g.geometry,hash:g.hash,style,rev:current.rev+1};
      if(current.pointFromMap&&!hasAddress(input))Object.assign(input,g.point);
      input.details={...input.details,mapLink:stored};
      await tx.incidents.revise({id:row.id,actor,expectedRevision:row.revision,input,historyAction:"map-geometry"});
      return {ok:true,card:await tx.incidents.item({id:row.id}),link:summary(row.id,stored)};
    }));
  }
  // Verknüpfung aufheben: Kachel, Kräfte und Zeichnung bleiben unverändert bestehen.
  // removeDrawing („Fläche entfernen“ in der ESAS-Karte): Die Fläche verschwindet auch aus den Lagekarten.
  async function unlink({scope,actor,lid,removeDrawing=false}){
    if(typeof removeDrawing!=="boolean")throw fail("Angabe zum Entfernen ungültig");
    const linkId=normalizeLinkId(lid);
    return domain.atomic({scope,board:true},async tx=>{
      const row=await tx.incidents.findByMapLink({lid:linkId});
      if(!row)return {ok:true,unlinked:false};
      const input=incidentInputFromRow(row);
      const {mapLink:_removed,...details}=input.details;
      if(removeDrawing)details.removedMapLinks=[...removedMapLinks(row.details),linkId].slice(-MAX_REMOVED);
      input.details=details;
      await tx.incidents.revise({id:row.id,actor,expectedRevision:row.revision,input,historyAction:"map-unlink"});
      return {ok:true,unlinked:true,card:await tx.incidents.item({id:row.id})};
    });
  }
  return Object.freeze({link,updateGeometry,unlink});
}

function summary(incidentId,m){
  return {lid:m.lid,incidentId,mapRevision:m.rev,hash:m.hash};
}

/**
 * Lesemodell für die Lagekarte: alle aktiven verknüpften Kacheln des Arbeitsbereichs mit Geometrie.
 * Bezeichnung und Farbe kommen aus ESAS (führend); keine Benutzerkennungen, keine internen Felder
 * außer der Kachel-ID für den ESAS-Standarddialog (bleibt im ESAS-Fenster, nie in der Kartendatei).
 */
export function projectMapLinks(rows,{contactVisibility}={}){
  const out=[];
  for(const row of rows){
    const m=readMapLink(row.details);
    if(!m||row.archived_at)continue;
    const kind=row.card_kind;
    out.push({lid:m.lid,incidentId:row.id,humanId:(kind!=="incident"?"B":row.origin==="import"?"E":"M")+"-"+row.human_id,
      cardKind:kind,title:row.title,column:row.column_id,color:row.area_color??null,
      mapRevision:m.rev,revision:row.revision,hash:m.hash,geometry:m.geometry,style:m.style??{},
      responsible:projectResponsible(readResponsible(row.details),contactVisibility)});
  }
  return out;
}
