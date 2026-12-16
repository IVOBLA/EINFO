import React,{createContext,useCallback,useContext,useEffect,useRef,useState} from "react";
import DemoVideoPicker,{demoVideoOfferPending,markDemoVideoOffered} from "./DemoVideoPicker.jsx";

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
  // Videoauswahl einmal nach der Anmeldung anbieten, sobald der Demomodus
  // bestätigt aktiv ist. Als angeboten markiert wird sofort beim Öffnen, damit
  // ein Neuladen der Seite das Fenster nicht erneut öffnet. Die Zwischenroute
  // #/start entscheidet erst über Arbeitsansicht oder /aufgaben (Seitenwechsel).
  // Dort noch nicht anzeigen oder als angeboten markieren.
  useEffect(()=>{
    if(offerVideos&&hash!=="#/start"&&window.location.hash!=="#/start"&&state?.demoMode&&!videoPicker&&demoVideoOfferPending()){
      markDemoVideoOffered();
      setVideoPicker(true);
    }
  },[offerVideos,hash,state?.demoMode,videoPicker]);
  const closeVideoPicker=useCallback(()=>setVideoPicker(false),[]);
  return <DemoContext.Provider value={{state,statusError,applyStatus}}>
    {state?.demoMode&&<div role="status" className="fixed top-0 left-1/2 -translate-x-1/2 z-[100] pointer-events-none bg-amber-500 text-black text-xs font-bold px-4 py-1 rounded-b shadow-md">DEMOMODUS AKTIV</div>}
    {children}
    {videoPicker&&<DemoVideoPicker onClose={closeVideoPicker}/>}
  </DemoContext.Provider>;
}
