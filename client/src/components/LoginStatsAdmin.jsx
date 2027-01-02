import React,{useCallback,useEffect,useState} from "react";
import LoginStatsChart from "./LoginStatsChart.jsx";

/** Anmeldezahlen ansehen und zurücksetzen (Import-Einstellungen, beim stabsunabhängigen Demomodus). */
export default function LoginStatsAdmin({locked=false}){
  const [logins,setLogins]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
  const call=useCallback(async method=>{
    const response=await fetch("/api/admin/login-stats",{method,credentials:"include",cache:"no-store"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(result.error||`Anfrage fehlgeschlagen (HTTP ${response.status})`);
    setLogins(result.logins);
  },[]);
  useEffect(()=>{call("GET").catch(e=>setError(e.message));},[call]);
  async function reset(){
    if(!window.confirm("Anmeldezahlen aller Stabsstellen und Benutzer auf null setzen? Das lässt sich nicht rückgängig machen."))return;
    setBusy(true);setError("");setMessage("");
    try{await call("DELETE");setMessage("Anmeldezahlen zurückgesetzt.");}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  return <div className="border-t pt-3 space-y-2 max-w-xl">
    <div className="font-semibold">Anmeldungen je Stabsstelle</div>
    <p className="text-xs text-gray-600">ESAS zählt jede Anmeldung. Bei aktivem stabsunabhängigem Demomodus zeigt der Anmeldeschirm die Zahlen als Balkendiagramm, auch ohne Anmeldung.</p>
    {logins&&(logins.length?<LoginStatsChart logins={logins}/>:<p className="text-sm text-gray-600">Noch keine Anmeldungen.</p>)}
    <button data-help="import.loginStatsReset" type="button" className="border px-3 py-1 rounded disabled:opacity-60"
      disabled={locked||busy||!logins?.length} onClick={reset}>Anmeldezahlen zurücksetzen</button>
    {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
    {message&&!error&&<p role="status" className="text-sm text-green-700">{message}</p>}
  </div>;
}
