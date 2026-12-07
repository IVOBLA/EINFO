// Scope selection applies only to automatic regional ETB proposals.
// Explicit manual ETB selections retain their existing independent workflow.
export const PEGEL_SCOPES = Object.freeze(["area","upstream","configured","station"]);
export const pegelRuleScope=rule=>rule.pegelScope??(rule.station?"station":"upstream");

export const validPegelBbox=b=>Array.isArray(b)&&b.length===4&&b.every(Number.isFinite)&&
  b[0]>=-180&&b[2]<=180&&b[1]>=-90&&b[3]<=90&&b[0]<b[2]&&b[1]<b[3];
export function pegelScopeArea(state,weatherBbox){
  const selected=state?.active?state.details?.bbox:null;
  if(validPegelBbox(selected))return {bbox:selected,source:"scenario"};
  if(validPegelBbox(weatherBbox))return {bbox:weatherBbox,source:"weather"};
  return {bbox:null,source:null};
}
function inside(bbox,p){
  return validPegelBbox(bbox)&&Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&
    p[0]>=bbox[0]&&p[0]<=bbox[2]&&p[1]>=bbox[1]&&p[1]<=bbox[3];
}
export async function classifyPegelScope(stations,area,readUpstream,{includeUpstream=true}={}){
  const unique=[...new Map(stations.map(s=>[String(s.key),s])).values()];
  const local=new Set(unique.filter(s=>inside(area.bbox,s.point)).map(s=>String(s.key)));
  const outside=unique.filter(s=>!local.has(String(s.key))&&Array.isArray(s.point)&&s.point.length===2&&s.point.every(Number.isFinite));
  let upstream={available:null,keys:[]};
  if(area.bbox&&includeUpstream&&outside.length){
    try{upstream=await readUpstream(area.bbox,outside);}catch{upstream={available:false,keys:[]};/* missing Geo data: local-only */}
  }
  // A missing network must never broaden scope. Only verified upstream keys count.
  const upstreamSet=new Set(upstream.available?upstream.keys:[]);
  return {...area,upstreamAvailable:upstream.available,
    stations:Object.fromEntries(unique.map(s=>[String(s.key),local.has(String(s.key))?"area":upstreamSet.has(String(s.key))?"upstream":"outside"]))};
}
export function matchesPegelScope(rule,row,scope){
  if(row.source!=="pegel")return true;
  const mode=pegelRuleScope(rule);
  if(mode==="station")return !!rule.station&&(rule.station===row.key||rule.station===row.station);
  if(mode==="configured")return true;
  const match=scope?.stations?.[String(row.key)];
  return match==="area"||(mode==="upstream"&&match==="upstream");
}
