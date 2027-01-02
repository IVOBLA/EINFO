import React,{useEffect,useState} from "react";
import LoginStatsChart from "./LoginStatsChart.jsx";
import {buildApiUrl} from "../utils/http.js";

const REFRESH_MS=30000;
/** Nur am Anmeldeschirm im Demomodus. Ein Fehler blendet das Diagramm aus und behindert die Anmeldung nicht. */
export default function DemoLoginStats(){
  const [data,setData]=useState(null);
  useEffect(()=>{
    let stopped=false;
    const load=async()=>{
      try{
        const response=await fetch(buildApiUrl("/api/demo/logins"),{cache:"no-store"});
        const next=response.ok?await response.json():null;
        if(!stopped)setData(next);
      }catch{if(!stopped)setData(null);}
    };
    void load();
    const timer=window.setInterval(load,REFRESH_MS);
    return()=>{stopped=true;window.clearInterval(timer);};
  },[]);
  if(!data?.demoMode)return null;
  return <section data-testid="demo-logins" className="bg-white shadow rounded-2xl p-6 w-[380px] max-w-full">
    <h2 className="text-lg font-semibold">Anmeldungen bisher</h2>
    <p className="text-xs text-gray-500 mb-4">Demomodus: Anzahl je Stabsstelle</p>
    {data.logins.length
      ?<div className="max-h-[70vh] overflow-y-auto"><LoginStatsChart logins={data.logins}/></div>
      :<p className="text-sm text-gray-600">Noch keine Anmeldungen.</p>}
  </section>;
}
