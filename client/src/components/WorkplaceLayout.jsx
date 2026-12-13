import React,{useState,useRef,useLayoutEffect,createContext} from "react";

export const VisibleWorkplacePanels=createContext(null);
const clampSplit=value=>Math.max(30,Math.min(75,value));

// Panels stay mounted while hidden/maximized, preserving dialogs and local
// component state. Each module owns its scrolling and DnD context.
export default function WorkplaceLayout({modules,panels,preferredModule}){
  const [hidden,setHidden]=useState([]);
  const [maximizedId,setMaximized]=useState(null);
  const [sizes,setSizes]=useState({});
  const [split,setSplit]=useState(66.67);
  const gridRef=useRef(null);
  const [splitWidth,setSplitWidth]=useState(0);
  useLayoutEffect(()=>{const grid=gridRef.current;if(!grid)return;const measure=()=>setSplitWidth(Math.max(0,grid.clientWidth-parseFloat(getComputedStyle(grid).paddingRight)-8));measure();const observer=new ResizeObserver(measure);observer.observe(grid);return ()=>observer.disconnect();},[]);
  const paired=preferredModule==="forces"&&modules.includes("forces")&&modules.includes("sections")&&!hidden.includes("forces")&&!hidden.includes("sections");
  const priority=id=>id===preferredModule?2:paired&&id==="sections"?1:0;
  const active=modules.filter(id=>panels[id]).sort((a,b)=>priority(b)-priority(a));
  const shown=active.filter(id=>!hidden.includes(id));
  const maximized=shown.includes(maximizedId)?maximizedId:null;
  const visiblePanels=shown.filter(id=>!maximized||id===maximized);
  const moveSplit=e=>{const grid=gridRef.current;if(!grid)return;const rect=grid.getBoundingClientRect();const width=grid.clientWidth-parseFloat(getComputedStyle(grid).paddingRight)-8;if(width>0)setSplit(clampSplit((e.clientX-rect.left)/width*100));};
  return <VisibleWorkplacePanels.Provider value={visiblePanels}><div className="flex flex-col flex-1 min-h-0 gap-2">
    {hidden.length>0&&<div className="flex gap-2 flex-wrap">{active.filter(id=>hidden.includes(id)).map(id=>
      <button key={id} type="button" className="header-btn" onClick={()=>setHidden(old=>old.filter(x=>x!==id))}>{panels[id].title} einblenden</button>)}</div>}
    <div className="relative flex-1 min-h-0">
    <div ref={gridRef} className="grid grid-cols-2 gap-2 h-full min-h-0 overflow-y-auto watermark-layer pr-[var(--fab-safe-margin)]" style={{gridTemplateColumns:paired?`minmax(0,${split}fr) minmax(0,${100-split}fr)`:"minmax(0,3fr) minmax(0,2fr)",gridAutoRows:maximized?"minmax(0,1fr)":"auto",alignContent:maximized?"stretch":"start",containerType:"size"}}>
      {active.map(id=>{
        const panel=panels[id],main=id===preferredModule,pairedMain=paired&&(main||id==="sections"),max=maximized===id,visible=shown.includes(id)&&(!maximized||max);
        const sizeKey=pairedMain&&!main?id+"-paired":id;
        return <section key={id} aria-label={panel.title} hidden={!visible} className={visible?"flex flex-col min-w-0 min-h-0 overflow-hidden bg-white rounded-xl shadow border":""}
          style={{gridColumn:max||(main&&!paired)||panel.wide?"1 / -1":undefined,height:max?"100%":main||pairedMain?"calc(max(100cqh, "+(panel.height??350)+"px) + "+(sizes[sizeKey]??0)+"px)":sizes[sizeKey]??panel.height??350}}>
          <div className="flex items-center flex-wrap gap-2 p-2 border-b shrink-0 rounded-t-xl bg-slate-100 text-slate-900">
            <h2 className="font-semibold flex-1">{panel.title}</h2>
            {!max&&<button type="button" className="header-btn" onClick={()=>setSizes(old=>({...old,[sizeKey]:main||pairedMain?Math.max(0,(old[sizeKey]??0)-100):Math.max(panel.minHeight??300,(old[sizeKey]??panel.height??350)-100)}))} aria-label={panel.title+" verkleinern"}>−</button>}
            {!max&&<button type="button" className="header-btn" onClick={()=>setSizes(old=>({...old,[sizeKey]:main||pairedMain?Math.min(1200,(old[sizeKey]??0)+100):Math.min(1200,(old[sizeKey]??panel.height??350)+100)}))} aria-label={panel.title+" vergrößern"}>+</button>}
            <button type="button" className="header-btn" onClick={()=>setMaximized(max?null:id)}>{max?"Wiederherstellen":"Maximieren"}</button>
            <button type="button" className="header-btn" onClick={()=>{setHidden(old=>[...old,id]);if(max)setMaximized(null);}}>Ausblenden</button>
          </div>
          <div className={panel.ownScroll?"flex-1 min-h-0 flex flex-col overflow-auto":"flex-1 min-h-0 overflow-auto"}>{panel.node}</div>
        </section>;
      })}
    </div>
    {paired&&!maximized&&<div role="separator" aria-label="Spaltenbreite ändern" aria-orientation="vertical" aria-valuemin={30} aria-valuemax={75} aria-valuenow={Math.round(split)} tabIndex={0}
      className="absolute top-0 bottom-0 z-30 w-2 cursor-col-resize touch-none bg-slate-300 hover:bg-sky-500 focus:bg-sky-500"
      style={{left:splitWidth*split/100}}
      onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);moveSplit(e);}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))moveSplit(e);}}
      onKeyDown={e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();setSplit(old=>clampSplit(e.key==="Home"?30:e.key==="End"?75:old+(e.key==="ArrowLeft"?-2:2)));}}}/>}
    </div>
  </div></VisibleWorkplacePanels.Provider>;
}
