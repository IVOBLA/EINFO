import React,{createContext,useCallback,useContext,useEffect,useRef,useState} from "react";

const DemoContext=createContext({state:null,applyStatus:()=>{}});
export function useDemoMode(){return useContext(DemoContext);}
export default function DemoModeProvider({children}){
  const [state,setState]=useState(null);
  const revision=useRef(0);
  const applyStatus=useCallback(value=>{
    revision.current++;
    setState(value);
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
        if(response.ok){
          const value=await response.json();
          if(!stopped&&revision.current===before)setState(value);
        }
      }catch{}finally{pending=false;}
    };
    void refresh();
    const timer=setInterval(refresh,5000);
    return ()=>{stopped=true;clearInterval(timer);};
  },[]);
  return <DemoContext.Provider value={{state,applyStatus}}>
    {state?.demoMode&&<div role="status" className="fixed top-0 left-1/2 -translate-x-1/2 z-[100] pointer-events-none bg-amber-500 text-black text-xs font-bold px-4 py-1 rounded-b shadow-md">DEMOMODUS AKTIV</div>}
    {children}
  </DemoContext.Provider>;
}
