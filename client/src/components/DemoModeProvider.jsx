import React,{createContext,useCallback,useContext,useEffect,useRef,useState} from "react";
import DemoVideoPicker from "./DemoVideoPicker.jsx";
import {takeDemoVideoOffer} from "../utils/demoVideoOffer.mjs";

const DemoContext=createContext({state:null,statusError:"",applyStatus:()=>{}});
export function useDemoMode(){return useContext(DemoContext);}
export default function DemoModeProvider({children,offerVideos=false}){
  const [state,setState]=useState(null);
  const [statusError,setStatusError]=useState("");
  const [videoPicker,setVideoPicker]=useState(false);
  const [hash,setHash]=useState(()=>window.location.hash);
  useEffect(()=>{
    const update=()=>setHash(window.location.hash);
    window.addEventListener("hashchange",update);
    update();
    return ()=>window.removeEventListener("hashchange",update);
  },[]);
  const revision=useRef(0);
  const applyStatus=useCallback(value=>{
    revision.current++;
    setState(value);setStatusError("");
  },[]);
  useEffect(()=>{
    let stopped=false;
    let pending=false;
    const refresh=async()=>{
      if(pending)return;
      pending=true;
      const before=revision.current;
      try{
        const response=await fetch("/api/operational/status",{credentials:"include",cache:"no-store"});
        if(!response.ok)throw Error(`Statusabruf fehlgeschlagen (HTTP ${response.status})`);
        {
          const value=await response.json();
          if(!stopped&&revision.current===before){setState(value);setStatusError("");}
        }
      }catch(error){if(!stopped&&revision.current===before)setStatusError(error.message||"Statusabruf fehlgeschlagen");}finally{pending=false;}
    };
    void refresh();
    const timer=setInterval(refresh,5000);
    return ()=>{stopped=true;clearInterval(timer);};
  },[]);
  // Videoauswahl nur einmal je Anmeldung, im Tab der Anmeldung. Der erste bestätigte Status nach
  // der Anmeldung löst das Angebot ein, auch bei ausgeschaltetem Demomodus: Wird dieser
  // erst später aktiviert, öffnet sich das Fenster nicht mitten in der Arbeit. Die
  // Zwischenroute #/start entscheidet erst über Arbeitsansicht oder /aufgaben
  // (Seitenwechsel), dort das Angebot noch nicht einlösen.
  useEffect(()=>{
    if(!offerVideos||!state||hash==="#/start"||window.location.hash==="#/start")return;
    if(takeDemoVideoOffer()&&state.demoMode)setVideoPicker(true);
  },[offerVideos,hash,state]);
  const closeVideoPicker=useCallback(()=>setVideoPicker(false),[]);
  return <DemoContext.Provider value={{state,statusError,applyStatus}}>
    {state?.demoMode&&<div role="status" className="fixed top-0 left-1/2 -translate-x-1/2 z-[100] pointer-events-none bg-amber-500 text-black text-xs font-bold px-4 py-1 rounded-b shadow-md">DEMOMODUS AKTIV</div>}
    {children}
    {videoPicker&&<DemoVideoPicker onClose={closeVideoPicker}/>}
  </DemoContext.Provider>;
}
