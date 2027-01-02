import {useEffect,useState} from "react";
import {buildApiUrl} from "./http.js";

const CHECK_MS=15000;
/**
 * Wartungssperre (KI-Benchmark oder Rücksicherung) am Anmeldeschirm. Liefert den Hinweistext oder "".
 * Nach dem Ende lädt die Seite einmal neu: Eine noch gültige Anmeldung gilt dann weiter.
 */
export function useMaintenance(){
  const [message,setMessage]=useState("");
  useEffect(()=>{
    let stopped=false,locked=false;
    const check=async()=>{
      let state;
      // Nicht erreichbar (z. B. Neustart): letzten bekannten Stand behalten.
      try{const response=await fetch(buildApiUrl("/api/maintenance"),{cache:"no-store"});state=response.ok?await response.json():null;}catch{return;}
      if(stopped||typeof state?.active!=="boolean")return;
      if(locked&&!state.active){window.location.reload();return;}
      locked=state.active;
      setMessage(state.active?state.message:"");
    };
    void check();
    const timer=window.setInterval(check,CHECK_MS);
    return()=>{stopped=true;window.clearInterval(timer);};
  },[]);
  return message;
}
