import React,{useState,useRef,useLayoutEffect,createContext} from "react";
import {clampSplit,defaultLayout,reconcileLayout,layoutCells} from "../../../server/utils/workplaceLayout.mjs";

export const VisibleWorkplacePanels=createContext(null);

// Stable section keys preserve mounted modules, dialogs and operational DnD.
export default function WorkplaceLayout({workplaceId,savedLayout,modules,panels,preferredModule,configuring,onCloseConfiguration,onBoardVisibilityChange}){
  const defaults=defaultLayout(modules.filter(id=>panels[id]),preferredModule,panels);
  const [layout,setLayout]=useState(()=>reconcileLayout(savedLayout,defaults));
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [hidden,setHidden]=useState([]),[maximizedId,setMaximized]=useState(null),[sizes,setSizes]=useState({});
  const gridRef=useRef(null),dragId=useRef(null);
  const [splitWidth,setSplitWidth]=useState(0);
  useLayoutEffect(()=>{const grid=gridRef.current;if(!grid)return;const measure=()=>setSplitWidth(Math.max(0,grid.clientWidth-parseFloat(getComputedStyle(grid).paddingRight)-8));measure();const observer=new ResizeObserver(measure);observer.observe(grid);return ()=>observer.disconnect();},[]);
  const current=reconcileLayout(layout,defaults),{split,items}=current;
  const active=items.map(x=>x.id),shown=active.filter(id=>!hidden.includes(id));
  const maximized=shown.includes(maximizedId)?maximizedId:null;
  const visiblePanels=shown.filter(id=>!maximized||id===maximized);
  const boardVisible=visiblePanels.includes("board");
  useLayoutEffect(()=>{onBoardVisibilityChange?.(boardVisible);},[boardVisible,onBoardVisibilityChange]);
  const cells=layoutCells(items.filter(x=>visiblePanels.includes(x.id)));
  const rows=[...new Set(cells.filter(x=>x.position!=="full").map(x=>x.row))];
  const changePosition=(id,position)=>setLayout({...current,items:items.map(x=>x.id===id?{id,position}:x)});
  function move(id,target){
    if(id===target)return;
    const from=items.findIndex(x=>x.id===id),to=items.findIndex(x=>x.id===target);
    if(from<0||to<0)return;
    const next=[...items];next.splice(to,0,...next.splice(from,1));setLayout({...current,items:next});
  }
  async function save(next=current){
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/workplaces/"+encodeURIComponent(workplaceId)+"/layout",{method:"PUT",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({layout:next})});
      if(!response.ok)throw Error("Layout konnte nicht gespeichert werden");
      setLayout(next??defaults);onCloseConfiguration();
    }catch(e){setError(e.message||"Layout konnte nicht gespeichert werden");}finally{setBusy(false);}
  }
  const moveSplit=e=>{const grid=gridRef.current;if(!grid)return;const rect=grid.getBoundingClientRect();const width=grid.clientWidth-parseFloat(getComputedStyle(grid).paddingRight)-8;if(width>0)setLayout({...current,split:clampSplit((e.clientX-rect.left)/width*100)});};
  return <VisibleWorkplacePanels.Provider value={visiblePanels}><div className="flex flex-col flex-1 min-h-0 gap-2">
    {active.some(id=>hidden.includes(id))&&<div className="flex gap-2 items-center flex-wrap">
      {active.filter(id=>hidden.includes(id)).map(id=><button key={id} type="button" className="header-btn" onClick={()=>setHidden(old=>old.filter(x=>x!==id))}>{panels[id].title} einblenden</button>)}
    </div>}
    {configuring&&<div className="flex flex-col gap-2 shrink-0" aria-label="Panelanordnung">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="header-btn" disabled={busy} onClick={onCloseConfiguration}>Konfiguration schließen</button>
        <button type="button" className="header-btn" disabled={busy} onClick={()=>save()}>Layout speichern</button>
        <button type="button" className="header-btn" disabled={busy} onClick={()=>save(null)}>Standardlayout wiederherstellen</button>
        {error&&<span role="alert" className="text-red-700">{error}</span>}
      </div>
      <div className="flex flex-wrap gap-2">
      {items.map(({id,position},index)=><div key={id} className="flex items-center gap-1 border rounded p-1 bg-white"
        draggable={!busy} onDragStart={e=>{dragId.current=id;e.dataTransfer.setData("text/plain",id);e.dataTransfer.effectAllowed="move";}}
        onDragEnd={()=>{dragId.current=null;}} onDragOver={e=>{if(dragId.current)e.preventDefault();}} onDrop={e=>{if(dragId.current){e.preventDefault();move(dragId.current,id);dragId.current=null;}}}>
        <span className="cursor-move font-medium">{panels[id].title}</span>
        <select aria-label={panels[id].title+" Position"} value={position} disabled={busy} onChange={e=>changePosition(id,e.target.value)}>
          <option value="left">Links</option><option value="right">Rechts</option><option value="full">Gesamte Breite</option>
        </select>
        <button type="button" className="header-btn" aria-label={panels[id].title+" nach vorne"} disabled={busy||index===0} onClick={()=>move(id,items[index-1].id)}>↑</button>
        <button type="button" className="header-btn" aria-label={panels[id].title+" nach hinten"} disabled={busy||index===items.length-1} onClick={()=>move(id,items[index+1].id)}>↓</button>
      </div>)}
      </div>
    </div>}
    <div className="relative flex-1 min-h-0">
    <div ref={gridRef} className="grid gap-2 h-full min-h-0 overflow-y-auto watermark-layer pr-[var(--fab-safe-margin)]" style={{gridTemplateColumns:`minmax(0,${split}fr) minmax(0,${100-split}fr)`,gridAutoRows:maximized?"minmax(0,1fr)":"auto",alignContent:maximized?"stretch":"start",containerType:"size"}}>
      {active.map(id=>{
        const panel=panels[id],main=id===preferredModule,max=maximized===id,visible=visiblePanels.includes(id);
        const cell=cells.find(x=>x.id===id);
        const pairedMain=preferredModule==="forces"&&id==="sections"&&shown.includes("forces")&&items.find(x=>x.id==="forces")?.position!=="full"&&cell?.position!=="full";
        const tall=main||pairedMain,sizeKey=id;
        return <section key={id} aria-label={panel.title} hidden={!visible} className={visible?"flex flex-col min-w-0 min-h-0 overflow-hidden bg-white rounded-xl shadow border":""}
          style={{gridColumn:max||cell?.position==="full"?"1 / -1":cell?.position==="right"?2:1,gridRow:max?1:cell?.row,height:max?"100%":tall?"calc(max(100cqh, "+(panel.height??350)+"px) + "+(sizes[sizeKey]??0)+"px)":sizes[sizeKey]??panel.height??350}}>
          <div className="flex items-center flex-wrap gap-2 p-2 border-b shrink-0 rounded-t-xl bg-slate-100 text-slate-900">
            <h2 className="font-semibold flex-1">{panel.title}</h2>
            {!max&&<button type="button" className="header-btn" onClick={()=>setSizes(old=>({...old,[sizeKey]:tall?Math.max(0,(old[sizeKey]??0)-100):Math.max(panel.minHeight??300,(old[sizeKey]??panel.height??350)-100)}))} aria-label={panel.title+" verkleinern"}>−</button>}
            {!max&&<button type="button" className="header-btn" onClick={()=>setSizes(old=>({...old,[sizeKey]:tall?Math.min(1200,(old[sizeKey]??0)+100):Math.min(1200,(old[sizeKey]??panel.height??350)+100)}))} aria-label={panel.title+" vergrößern"}>+</button>}
            <button type="button" className="header-btn" onClick={()=>setMaximized(max?null:id)}>{max?"Wiederherstellen":"Maximieren"}</button>
            <button type="button" className="header-btn" onClick={()=>{setHidden(old=>[...old,id]);if(max)setMaximized(null);}}>Ausblenden</button>
          </div>
          <div className={panel.ownScroll?"flex-1 min-h-0 flex flex-col overflow-auto":"flex-1 min-h-0 overflow-auto"}>{panel.node}</div>
        </section>;
      })}
      {!maximized&&rows.map((row,index)=><div key={"split-"+row} style={{gridRow:row,gridColumn:"1 / -1"}} className="relative pointer-events-none z-30">
        <div role={index===0?"separator":undefined} aria-label={index===0?"Spaltenbreite ändern":undefined} aria-orientation={index===0?"vertical":undefined}
          aria-valuemin={index===0?30:undefined} aria-valuemax={index===0?75:undefined} aria-valuenow={index===0?Math.round(split):undefined} tabIndex={index===0?0:-1}
          className="absolute top-0 bottom-0 w-2 cursor-col-resize touch-none pointer-events-auto bg-slate-300 hover:bg-sky-500 focus:bg-sky-500"
          style={{left:splitWidth*split/100}}
          onPointerDown={e=>{e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);moveSplit(e);}}
          onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))moveSplit(e);}}
          onKeyDown={e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();setLayout({...current,split:clampSplit(e.key==="Home"?30:e.key==="End"?75:split+(e.key==="ArrowLeft"?-2:2))});}}}/>
      </div>)}
    </div>
    </div>
  </div></VisibleWorkplacePanels.Provider>;
}
