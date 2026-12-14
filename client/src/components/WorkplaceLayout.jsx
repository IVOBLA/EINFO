import React,{useState,useRef,useLayoutEffect,createContext} from "react";
import {clampSplit,defaultLayout,reconcileLayout,layoutCells,MAX_PANEL_HEIGHT} from "../../../server/utils/workplaceLayout.mjs";

import {boardViewModeApplies} from "../utils/boardViewMode.js";
export const VisibleWorkplacePanels=createContext(null);
const PANEL_BUTTON="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded bg-sky-700 text-white hover:bg-sky-800 focus-visible:ring-2 focus-visible:ring-sky-500";

// Stable section keys preserve mounted modules, dialogs and operational DnD.
export default function WorkplaceLayout({workplaceId,savedLayout,modules,panels,preferredModule,configuring,onCloseConfiguration,onPanelVisibilityChange}){
  const defaults=defaultLayout(modules.filter(id=>panels[id]),preferredModule,panels);
  const [layout,setLayout]=useState(()=>reconcileLayout(savedLayout,defaults));
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [hidden,setHidden]=useState([]),[maximizedId,setMaximized]=useState(null);
  const gridRef=useRef(null),dragId=useRef(null),resizeRef=useRef(null);
  const [splitWidth,setSplitWidth]=useState(0),[gridHeight,setGridHeight]=useState(0);
  useLayoutEffect(()=>{const grid=gridRef.current;if(!grid)return;const measure=()=>{setSplitWidth(Math.max(0,grid.clientWidth-parseFloat(getComputedStyle(grid).paddingRight)-8));setGridHeight(grid.clientHeight);};measure();const observer=new ResizeObserver(measure);observer.observe(grid);return ()=>observer.disconnect();},[]);
  const current=reconcileLayout(layout,defaults),{split,items}=current;
  const active=items.map(x=>x.id),shown=active.filter(id=>!hidden.includes(id));
  const maximized=shown.includes(maximizedId)?maximizedId:null;
  const visiblePanels=shown.filter(id=>!maximized||id===maximized);
  const boardVisible=visiblePanels.includes("board");
  const modeVisible=boardViewModeApplies(visiblePanels);
  useLayoutEffect(()=>{onPanelVisibilityChange?.(boardVisible,modeVisible);},[boardVisible,modeVisible,onPanelVisibilityChange]);
  const cells=layoutCells(items.filter(x=>visiblePanels.includes(x.id)));
  const rows=[...new Set(cells.filter(x=>x.position!=="full").map(x=>x.row))];
  const changePosition=(id,position)=>setLayout({...current,items:items.map(x=>x.id===id?{...x,position}:x)});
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
  function setPanelHeight(id,height,min,max){
    const value=Math.round(Math.max(min,Math.min(max,height)));
    setLayout(old=>{const next=reconcileLayout(old,defaults);return {...next,items:next.items.map(item=>item.id===id?{...item,height:value}:item)};});
  }
  function startPanelResize(e,id,min){
    if(e.button!==0)return;
    const height=e.currentTarget.closest("section")?.getBoundingClientRect().height;
    if(!Number.isFinite(height))return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current={id,pointerId:e.pointerId,startY:e.clientY,height,min,max:Math.min(MAX_PANEL_HEIGHT,Math.max(1200,height))};
  }
  function movePanelResize(e,id){
    const drag=resizeRef.current;
    if(drag?.id===id&&drag.pointerId===e.pointerId&&e.currentTarget.hasPointerCapture(e.pointerId))
      setPanelHeight(id,drag.height+e.clientY-drag.startY,drag.min,drag.max);
  }
  function keyPanelResize(e,id,min){
    if(!["ArrowUp","ArrowDown","Home","End"].includes(e.key))return;
    e.preventDefault();
    const height=e.currentTarget.closest("section")?.getBoundingClientRect().height;
    if(!Number.isFinite(height))return;
    const max=Math.min(MAX_PANEL_HEIGHT,Math.max(1200,height));
    setPanelHeight(id,e.key==="Home"?min:e.key==="End"?max:height+(e.key==="ArrowUp"?-50:50),min,max);
  }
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
        const tall=main||pairedMain,savedHeight=items.find(item=>item.id===id)?.height;
        const minHeight=panel.minHeight??300,defaultHeight=tall?Math.max(gridHeight,panel.height??350):panel.height??350;
        const panelHeight=savedHeight??defaultHeight;
        // Do not create a separate stacking context for each panel: embedded modals must cover the splitter.
        return <section key={id} aria-label={panel.title} hidden={!visible} className={visible?"flex flex-col min-w-0 min-h-0 overflow-hidden bg-white rounded-xl shadow border":""}
          style={{zIndex:"auto",gridColumn:max||cell?.position==="full"?"1 / -1":cell?.position==="right"?2:1,gridRow:max?1:cell?.row,height:max?"100%":savedHeight??(tall?"max(100cqh, "+(panel.height??350)+"px)":panel.height??350)}}>
          <div className="flex items-center flex-wrap gap-1 p-1.5 border-b shrink-0 rounded-t-xl bg-slate-100 text-slate-900">
            <h2 className="font-semibold flex-1">{panel.title}</h2>
            <button type="button" className={PANEL_BUTTON} aria-label={max?"Wiederherstellen":"Maximieren"} title={max?"Wiederherstellen":"Maximieren"} onClick={()=>setMaximized(max?null:id)}>
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{max?<path d="M8 3v5H3m13-5v5h5M8 21v-5H3m13 5v-5h5"/>:<path d="M3 8V3h5m8 0h5v5M3 16v5h5m8 0h5v-5"/>}</svg>
            </button>
            <button type="button" className={PANEL_BUTTON} aria-label="Ausblenden" title="Ausblenden" onClick={()=>{setHidden(old=>[...old,id]);if(max)setMaximized(null);}}>
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A10.9 10.9 0 0 1 12 5c5.5 0 9 7 9 7a15.7 15.7 0 0 1-2.4 3.3M6.2 6.2A17 17 0 0 0 3 12s3.5 7 9 7a9.5 9.5 0 0 0 4.1-1"/></svg>
            </button>
          </div>
          <div className={panel.ownScroll?"flex-1 min-h-0 flex flex-col overflow-auto":"flex-1 min-h-0 overflow-auto"}>{panel.node}</div>
          {!max&&visible&&<div role="separator" aria-label={panel.title+" Höhe ändern"} aria-orientation="horizontal"
            aria-valuemin={minHeight} aria-valuemax={Math.min(MAX_PANEL_HEIGHT,Math.max(1200,panelHeight))} aria-valuenow={Math.round(panelHeight)} tabIndex={0}
            title="Panelhöhe durch Ziehen oder Pfeiltasten ändern"
            className="h-2 shrink-0 flex items-center justify-center cursor-row-resize touch-none bg-slate-100 hover:bg-sky-200 focus:bg-sky-200"
            onPointerDown={e=>startPanelResize(e,id,minHeight)} onPointerMove={e=>movePanelResize(e,id)}
            onLostPointerCapture={()=>{if(resizeRef.current?.id===id)resizeRef.current=null;}}
            onKeyDown={e=>keyPanelResize(e,id,minHeight)}>
            <span aria-hidden="true" className="w-10 h-0.5 rounded bg-slate-400 pointer-events-none"/>
          </div>}
        </section>;
      })}
      {!maximized&&rows.map((row,index)=><div key={"split-"+row} style={{gridRow:row,gridColumn:"1 / -1"}} className="relative pointer-events-none z-30">
        <div data-workplace-splitter role={index===0?"separator":undefined} aria-label={index===0?"Spaltenbreite ändern":undefined} aria-orientation={index===0?"vertical":undefined}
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
