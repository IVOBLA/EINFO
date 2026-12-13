import React,{useState} from "react";

// Panels stay mounted while hidden/maximized, preserving dialogs and local
// component state. Each module owns its scrolling and DnD context.
export default function WorkplaceLayout({modules,panels,requiredModule}){
  const [hidden,setHidden]=useState([]);
  const [maximizedId,setMaximized]=useState(null);
  const [sizes,setSizes]=useState({});
  const active=modules.filter(id=>panels[id]).sort((a,b)=>Number(b===requiredModule)-Number(a===requiredModule));
  const shown=active.filter(id=>!hidden.includes(id));
  const maximized=shown.includes(maximizedId)?maximizedId:null;
  return <div className="flex flex-col flex-1 min-h-0 gap-2">
    {hidden.length>0&&<div className="flex gap-2 flex-wrap">{active.filter(id=>hidden.includes(id)).map(id=>
      <button key={id} type="button" className="header-btn" onClick={()=>setHidden(old=>old.filter(x=>x!==id))}>{panels[id].title} einblenden</button>)}</div>}
    <div className="grid grid-cols-2 gap-2 flex-1 min-h-0 overflow-y-auto watermark-layer pr-[var(--fab-safe-margin)]" style={{gridTemplateColumns:"minmax(0,3fr) minmax(0,2fr)",gridAutoRows:maximized?"minmax(0,1fr)":"auto",alignContent:maximized?"stretch":"start",containerType:"size"}}>
      {active.map(id=>{
        const panel=panels[id],main=id===requiredModule,max=maximized===id,visible=shown.includes(id)&&(!maximized||max);
        return <section key={id} aria-label={panel.title} hidden={!visible} className={visible?"flex flex-col min-w-0 min-h-0 overflow-hidden bg-white rounded-xl shadow border":""}
          style={{gridColumn:max||main||panel.wide?"1 / -1":undefined,height:max?"100%":main?"calc(max(100cqh, "+(panel.height??350)+"px) + "+(sizes[id]??0)+"px)":sizes[id]??panel.height??350}}>
          <div className="flex items-center flex-wrap gap-2 p-2 border-b shrink-0 rounded-t-xl bg-slate-100 text-slate-900">
            <h2 className="font-semibold flex-1">{panel.title}</h2>
            {!max&&<button type="button" className="header-btn" onClick={()=>setSizes(old=>({...old,[id]:main?Math.max(0,(old[id]??0)-100):Math.max(panel.minHeight??300,(old[id]??panel.height??350)-100)}))} aria-label={panel.title+" verkleinern"}>−</button>}
            {!max&&<button type="button" className="header-btn" onClick={()=>setSizes(old=>({...old,[id]:main?Math.min(1200,(old[id]??0)+100):Math.min(1200,(old[id]??panel.height??350)+100)}))} aria-label={panel.title+" vergrößern"}>+</button>}
            <button type="button" className="header-btn" onClick={()=>setMaximized(max?null:id)}>{max?"Wiederherstellen":"Maximieren"}</button>
            <button type="button" className="header-btn" onClick={()=>{setHidden(old=>[...old,id]);if(max)setMaximized(null);}}>Ausblenden</button>
          </div>
          <div className={panel.ownScroll?"flex-1 min-h-0 flex flex-col overflow-auto":"flex-1 min-h-0 overflow-auto"}>{panel.node}</div>
        </section>;
      })}
    </div>
  </div>;
}
