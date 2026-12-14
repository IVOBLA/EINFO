// Layout is presentation only; the server's allowed module list is authoritative.
import {MODULE_CATALOG} from "./workplaceCatalog.mjs";
export const MAX_PANEL_HEIGHT=10000;
export const validPanelHeight=(id,height)=>Number.isInteger(height)&&height>=(MODULE_CATALOG[id]?.minHeight??300)&&height<=MAX_PANEL_HEIGHT;
export const clampSplit=value=>Math.max(30,Math.min(75,value));
export function defaultLayout(modules,preferred,panels){
  const paired=preferred==="forces"&&modules.includes("forces")&&modules.includes("sections");
  const priority=id=>id===preferred?2:paired&&id==="sections"?1:0;
  let next="left";
  return {split:paired?66.67:60,items:[...modules].sort((a,b)=>priority(b)-priority(a)).map(id=>{
    const position=(id===preferred&&!paired)||panels[id]?.wide?"full":next;
    next=position==="left"?"right":"left";
    return {id,position};
  })};
}
export function reconcileLayout(saved,defaults){
  if(!saved)return defaults;
  const allowed=new Set(defaults.items.map(x=>x.id)),seen=new Set();
  const items=[];
  for(const item of saved.items??[]){
    if(allowed.has(item.id)&&!seen.has(item.id)&&["left","right","full"].includes(item.position)){
      const {id,position,height}=item;
      items.push({id,position,...(validPanelHeight(id,height)?{height}:{})});seen.add(id);
    }
  }
  return {split:Number.isFinite(saved.split)?clampSplit(saved.split):defaults.split,
    items:[...items,...defaults.items.filter(x=>!seen.has(x.id))]};
}
// Explicit grid coordinates avoid implicit auto-placement moving a panel across
// a full-width panel or into the wrong column.
export function layoutCells(items){
  let row=1,used=new Set();
  return items.map(({id,position})=>{
    if(position==="full"||used.has(position)){if(used.size)row++;used.clear();}
    const cell={id,position,row};
    if(position==="full"){row++;used.clear();}
    else{used.add(position);if(used.size===2){row++;used.clear();}}
    return cell;
  });
}
