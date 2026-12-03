import React,{useEffect,useState} from "react";
import EinsatztagebuchPanel from "../pages/EinsatztagebuchPanel.jsx";

export default function EtbTransferButton({reference,className="border rounded px-3 py-1.5 text-sm"}){
  const [allowed,setAllowed]=useState(false),[open,setOpen]=useState(false);
  useEffect(()=>{
    if(!reference)return;
    const controller=new AbortController();
    fetch("/api/protokolle/etb/access",{credentials:"include",cache:"no-store",signal:controller.signal})
      .then(r=>r.ok?r.json():{canEdit:false}).then(data=>setAllowed(data.canEdit===true)).catch(()=>{});
    return ()=>controller.abort();
  },[Boolean(reference)]);
  if(!reference||!allowed)return null;
  return <>
    <button type="button" className={className} aria-haspopup="dialog" onClick={()=>setOpen(true)}>Ins ETB übernehmen</button>
    {open&&<EinsatztagebuchPanel initialReference={reference} onClose={()=>setOpen(false)} />}
  </>;
}
