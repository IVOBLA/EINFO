import React,{useEffect,useRef,useState} from "react";

// Videoauswahl beim Start im Demomodus. Wird einmal je Anmeldung und Browser-Tab
// angeboten; Schließen (✕, Esc, Klick daneben) beendet die Auswahl ohne Video.
export const DEMO_VIDEO_OFFERED_KEY="einfo.demoVideos.offered";

export function demoVideoOfferPending(){
  try{return sessionStorage.getItem(DEMO_VIDEO_OFFERED_KEY)!=="1";}catch{return true;}
}
export function markDemoVideoOffered(){
  try{sessionStorage.setItem(DEMO_VIDEO_OFFERED_KEY,"1");}catch{}
}
export function resetDemoVideoOffer(){
  try{sessionStorage.removeItem(DEMO_VIDEO_OFFERED_KEY);}catch{}
}

// Ohne Vorschaubild (ältere Installationen): Standbild aus dem Video nach der Anfangsanimation.
const FALLBACK_PREVIEW_S=20;

function Preview({video,onSelect}){
  const ref=useRef(null);
  // Vorschaubild = vom Server geliefertes Poster aus der ersten Bedienszene (kein weißes Bild).
  // Beim Darüberfahren läuft die Vorschau stumm an; erst dann wird das Video geladen.
  const start=video.poster?0:FALLBACK_PREVIEW_S;
  return <button type="button" onClick={()=>onSelect(video)}
    onMouseEnter={()=>{ref.current?.play?.().catch(()=>{});}}
    onMouseLeave={()=>{const v=ref.current;if(v){v.pause();v.currentTime=start;}}}
    className="text-left rounded-lg border border-gray-200 bg-white hover:border-blue-500 hover:shadow focus:outline-none focus:ring-2 focus:ring-blue-500 overflow-hidden">
    <video ref={ref} src={video.poster?video.video:`${video.video}#t=${FALLBACK_PREVIEW_S}`} poster={video.poster||undefined}
      preload={video.poster?"none":"metadata"} muted playsInline
      className="w-full aspect-video bg-black object-cover pointer-events-none"/>
    <div className="px-2 py-1.5 text-sm font-medium text-gray-800">{video.title}</div>
  </button>;
}

export default function DemoVideoPicker({onClose}){
  const [videos,setVideos]=useState(null);
  const [error,setError]=useState("");
  const [current,setCurrent]=useState(null);
  useEffect(()=>{
    let stopped=false;
    fetch("/api/demo-videos",{credentials:"include",cache:"no-store"})
      .then(r=>r.ok?r.json():Promise.reject(new Error("HTTP "+r.status)))
      .then(data=>{if(!stopped)setVideos(Array.isArray(data?.videos)?data.videos:[]);})
      .catch(e=>{if(!stopped){setError(e.message);setVideos([]);}});
    return ()=>{stopped=true;};
  },[]);
  useEffect(()=>{
    const onKey=e=>{if(e.key==="Escape"){if(current)setCurrent(null);else onClose();}};
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[current,onClose]);

  const groups=[];
  for(const v of videos||[]){
    let g=groups.find(x=>x.id===v.group);
    if(!g)groups.push(g={id:v.group,label:v.groupLabel,items:[]});
    g.items.push(v);
  }

  return <div className="fixed inset-0 z-[200] bg-black/60 flex items-center justify-center p-4"
    onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div role="dialog" aria-modal="true" aria-labelledby="demo-video-title"
      className="bg-gray-50 rounded-xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b bg-white rounded-t-xl">
        <h2 id="demo-video-title" className="text-lg font-semibold">
          {current?current.title:"Demomodus – Schulungsvideo auswählen"}
        </h2>
        <div className="flex gap-2">
          {current&&<button type="button" onClick={()=>setCurrent(null)}
            className="px-3 py-1 rounded border text-sm hover:bg-gray-100">Zurück zur Auswahl</button>}
          <button type="button" onClick={onClose} aria-label="Schließen" title="Schließen (ohne Video)"
            className="px-3 py-1 rounded border text-sm hover:bg-gray-100">✕</button>
        </div>
      </div>
      <div className="overflow-y-auto p-4">
        {current?(
          <video key={current.id} src={current.video} controls autoPlay playsInline className="w-full max-h-[75vh] bg-black rounded">
            {current.subtitles&&<track kind="subtitles" srcLang="de" label="Deutsch" src={current.subtitles}/>}
          </video>
        ):videos===null?(
          <div className="text-sm text-gray-600">Videos werden geladen …</div>
        ):videos.length===0?(
          <div className="text-sm text-gray-600">{error?`Videos konnten nicht geladen werden (${error}).`:"Keine Schulungsvideos vorhanden."}</div>
        ):(
          <>
            <p className="text-sm text-gray-600 mb-3">Video anklicken, um es abzuspielen. Wer kein Video sehen möchte, schließt dieses Fenster.</p>
            {groups.map(g=><section key={g.id} className="mb-5">
              <h3 className="text-sm font-semibold text-gray-700 mb-2">{g.label}</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {g.items.map(v=><Preview key={v.id} video={v} onSelect={setCurrent}/>)}
              </div>
            </section>)}
          </>
        )}
      </div>
    </div>
  </div>;
}
