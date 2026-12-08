// client/src/components/BackupPanel.jsx
// Adminpanel: automatische Sicherung (Intervall, Aufbewahrung), Liste der Sicherungen mit Rücksicherung,
// Download und externe Sicherung per SFTP/SSH.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { databaseRestoreUrl, databaseRestoreResult } from "./databaseRestore.mjs";
import {backupInventory,backupTypes,filterBackupInventory,isNewerExternalReceipt} from "./backupInventory.mjs";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";
import { AdminPanelHelp } from "./admin/AdminHelp.jsx";

const API = "/api/admin/backup";

async function call(method, path, body) {
  const r = await fetch(`${API}${path}`, {
    method,
    credentials: "include",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  if (!r.ok || data?.ok === false) throw new Error(data?.error || r.statusText || "Fehler");
  return data;
}

function editableBackupConfig(config){
  if(!config)return config;
  const {keyFile,gpgRecipient,...external}=config.external;
  return {...config,external};
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("de-AT") : "–");
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const KIND = { "scheduled-internal":"automatisch intern","scheduled-external":"automatisch extern",auto: "automatisch", manual: "manuell", external: "für externen Upload", "pre-restore": "vor Rücksicherung" };

const labels={running:"läuft",completed:"fertig",deferred:"verschoben",failed:"fehlgeschlagen",interrupted:"unterbrochen",deleted:"gelöscht"};
function SetupStep({number,title,status,done,current,helpId,children}){
  return <li className={`space-y-2 rounded border p-3 ${done?"border-green-300 bg-green-50":current?"border-blue-400":""}`}
    aria-current={current?"step":undefined}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <span className="flex items-center gap-2"><h3 className="font-medium">{number}. {title}</h3>{helpId&&<AdminPanelHelp helpId={helpId} title={title}/>}</span>
      <span className={done?"font-medium text-green-800":"text-slate-700"}>{status}</span>
    </div>
    {children}
  </li>;
}

function BackupDetail({title,id,open,helpId,children}){
  return <details id={id} open={open} className="rounded border">
    <summary data-help="admin.sectionToggle" className="cursor-pointer rounded bg-slate-50 p-3 font-medium">
      <span className="inline-flex items-center gap-2 align-middle">{title}{helpId&&<AdminPanelHelp helpId={helpId} title={title}/>}</span>
    </summary>
    <div className="grid gap-3 p-3">{children}</div>
  </details>;
}
function ScheduleFields({value,change,disabled,min=1,max=43200,keepMax=365}){
  return <div className="flex flex-wrap gap-2">
    <label>Intervall normal (Min.) <input data-help="backup-intervals.normalMinutes" className="w-24 rounded border p-1" type="number" min={min} max={max} value={value.normalMinutes}
      disabled={disabled} onChange={event=>change("normalMinutes",Number(event.target.value))}/></label>
    <label>Intervall Stab (Min.) <input data-help="backup-intervals.activeMinutes" className="w-24 rounded border p-1" type="number" min={1} max={max} value={value.activeMinutes}
      disabled={disabled} onChange={event=>change("activeMinutes",Number(event.target.value))}/></label>
    <label>Startzeit normal <input data-help="backup-intervals.at" className="rounded border p-1" type="time" value={value.at} disabled={disabled} onChange={event=>change("at",event.target.value)}/></label>
    <label>Aufbewahren <input data-help="backup-intervals.keep" className="w-20 rounded border p-1" type="number" min={1} max={keepMax} value={value.keep}
      disabled={disabled} onChange={event=>change("keep",Number(event.target.value))}/></label>
    <label><input data-help="backup-intervals.onStart" type="checkbox" checked={value.onStart} disabled={disabled} onChange={event=>change("onStart",event.target.checked)}/> bei Stabsbeginn</label>
    <label><input data-help="backup-intervals.onEnd" type="checkbox" checked={value.onEnd} disabled={disabled} onChange={event=>change("onEnd",event.target.checked)}/> bei Stabsende</label>
  </div>;
}

export default function BackupPanel({ locked = false }) {
  const [state, setState] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [externalActionBusy, setExternalActionBusy] = useState(false);
  const [sshIdentity,setSshIdentity]=useState(null);
  const [hostKey,setHostKey]=useState(null);
  const [gpgKeyFile,setGpgKeyFile]=useState(null);
  const gpgInput=useRef(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [uploadFile, setUploadFile] = useState(null);
  const uploadInput = useRef(null);
  const [dbTargetState, setDbTarget] = useState(null);
  const [dbTargetError,setDbTargetError]=useState(null);
  const [dbRestoreRole,setDbRestoreRole]=useState("core");
  const dbTarget={...(dbRestoreRole==="system"?dbTargetState?.system:dbTargetState?.targets?.find(t=>t.role===dbRestoreRole)),maintenance:dbTargetState?.maintenance};
  const [dbJobs,setDbJobs]=useState([]);
  const [dbStatus,setDbStatus]=useState([]);
  const [packs,setPacks]=useState([]);
  const [archives,setArchives]=useState([]);
  const [remoteSnapshot,setRemote]=useState(null);
  const remote=remoteSnapshot?.archives??null;
  const remoteCheckedAt=remoteSnapshot?.checkedAt??null;
  const [prerequisites,setPrerequisites]=useState(null);
  const [recoveryChecks,setRecoveryChecks]=useState(null);
  useEffect(()=>{
    call("GET","/disaster-recovery/checks").then(setRecoveryChecks).catch(()=>{});
  },[]);
  const [connectionTest,setConnectionTest]=useState("");
  const [filters,setFilters]=useState({type:"",location:"",descending:true});
  const [packType,setPackType]=useState("operational");
  const refreshPacks=useCallback(async()=>{try{setPacks((await call("GET","/database/packages")).packages||[]);}catch{}},[]);
  useEffect(()=>{refreshPacks();const timer=setInterval(refreshPacks,3000);return()=>clearInterval(timer);},[refreshPacks]);
  useEffect(()=>{
    const refresh=()=>{
      call("GET","/archive-package").then(r=>setArchives(r.archives??[])).catch(()=>{});
      call("GET","/database/packages/prerequisites").then(setPrerequisites).catch(()=>setPrerequisites(null));
    };
    refresh();
    const timer=setInterval(refresh,15000);
    return()=>clearInterval(timer);
  },[]);
  const [dbSchedule,setDbSchedule]=useState(null);
  const [dbScheduleDraft,setDbScheduleDraft]=useState(null);
  const refreshSchedules=useCallback(async()=>{try{const data=await call("GET","/database/schedules");setDbSchedule(data);setDbScheduleDraft(d=>d??data.config);}catch{}},[]);
  useEffect(()=>{refreshSchedules();const timer=setInterval(refreshSchedules,15000);return()=>clearInterval(timer);},[refreshSchedules]);
  const editSchedule=(k,field,value)=>setDbScheduleDraft(d=>({...d,[k]:{...d[k],[field]:value}}));
  useEffect(()=>{const refresh=()=>call("GET","/database/status").then(r=>setDbStatus(r.databases||[])).catch(()=>{});refresh();const timer=setInterval(refresh,30000);return()=>clearInterval(timer);},[]);
  const refreshDbJobs=useCallback(async()=>{try{setDbJobs((await call("GET","/database/jobs")).jobs||[]);}catch{}},[]);
  useEffect(()=>{refreshDbJobs();const timer=setInterval(refreshDbJobs,3000);return()=>clearInterval(timer);},[refreshDbJobs]);
  const [dbSha,setDbSha]=useState("");
  const [dbDump, setDbDump] = useState(null);
  const [restoreSource,setRestoreSource]=useState(null);
  const [dbTrusted, setDbTrusted] = useState(false);
  const [dbConfirm, setDbConfirm] = useState("");
  const [dbRestoring, setDbRestoring] = useState(false);
  const dbFileInput = useRef(null);
  // Ignore older poll responses that arrive after the final restore status.
  const targetRequest = useRef(0);
  const refreshDbTarget = useCallback(async () => {
    const request = ++targetRequest.current;
    try {
      const response=await fetch(API+"/database/restore-target",{
        credentials:"include",cache:"no-store",signal:AbortSignal.timeout(15000),
      });
      if(!response.ok)throw Object.assign(Error(),{status:response.status});
      const target=await response.json();
      if(!Array.isArray(target?.targets)||!target.system)throw Error();
      if(request===targetRequest.current){
        setDbTarget(target);
        setDbTargetError(null);
      }
    }catch(error){
      if(request===targetRequest.current){
        setDbTarget(null);
        setDbTargetError(error.name==="TimeoutError"?"timeout":error.status??"unavailable");
      }
    }
  }, []);
  useEffect(() => {
    refreshDbTarget();
    const timer = setInterval(refreshDbTarget, 30000);
    return () => { clearInterval(timer); targetRequest.current++; };
  }, [refreshDbTarget]);

  const load = useCallback(async () => {
    try {
      const s = await call("GET", "");
      setState(s);
      setCfg((cur) => cur ?? editableBackupConfig(s.config));
    } catch (e) { setErr(e.message); }
  }, []);

  useEffect(() => { load(); const t = setInterval(load, 3000); return () => clearInterval(t); }, [load]);

  const act = async (fn, okMsg, isExternal = false) => {
    const setActionBusy = isExternal ? setExternalActionBusy : setBusy;
    setErr(""); setMsg(""); setActionBusy(true);
    try { if (isExternal) setRemote(null); const r = await fn(); if (okMsg) setMsg(typeof okMsg === "function" ? okMsg(r) : okMsg); if (!r?.reauthRequired) await load(); }
    catch (e) { setErr(e.message || "Fehler"); await load(); }
    finally { setActionBusy(false); }
  };

  const setExt = (k,v) => {
    if(k==="host"||k==="port")setHostKey(null);
    if(["host","port","user","keyFile","remoteDir"].includes(k))setConnectionTest("");
    if(k==="keyFile")setSshIdentity(null);
    setCfg(c=>({...c,external:{...c.external,[k]:v}}));
  };
  const hostTarget=()=>({host:cfg.external.host,port:cfg.external.port});
  const createSshKey=()=>act(async()=>{
    const result=await call("POST","/external/ssh/key",{});
    setSshIdentity(result.identity);
    setCfg(c=>{
      const {keyFile,...external}=c.external;
      return {...c,external};
    });
  },"SSH-Schlüssel ist für Sicherungen eingerichtet.",true);
  const confirmHostKey=()=>act(async()=>{
    if(!window.confirm(`Den unabhängig geprüften Fingerabdruck für ${hostKey.host}:${hostKey.port} hinterlegen?\n${hostKey.fingerprint}`))return;
    await call("POST","/external/ssh/host/confirm",{...hostTarget(),fingerprint:hostKey.fingerprint,confirmed:true});
    setHostKey(null);
    setConnectionTest("");
    return {confirmed:true};
  },result=>result?.confirmed?"SSH-Hostschlüssel hinterlegt.":"",true);
  const importGpgKey=()=>act(async()=>{
    if(gpgKeyFile.size>65536)throw Error("Öffentliche GPG-Schlüsseldatei ist zu groß.");
    const publicKey=await gpgKeyFile.text();
    if(!publicKey.trim().startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----"))
      throw Error("Bitte eine öffentliche ASCII-GPG-Schlüsseldatei auswählen.");
    const result=await call("POST","/external/gpg",{publicKey});
    setGpgKeyFile(null);
    if(gpgInput.current)gpgInput.current.value="";
    return result;
  },result=>`GPG-Empfänger eingerichtet: ${result.gpgRecipient}`,true);
  const disabled = locked || busy;
  const externalDisabled = locked || externalActionBusy || state?.externalBusy;

  // Einstellungen über die Leiste des Admin-Bereichs speichern/verwerfen
  useAdminSave("backup", {
    label: "Sicherung", value: cfg ?? undefined, setValue: setCfg, baseKey: cfg ? "loaded" : "loading", enabled: !!cfg,
    save: async () => { setErr(""); setMsg(""); const keyChanged=cfg.external.keyFile!==undefined&&state?.config?.external?.keyFile&&cfg.external.keyFile!==state.config.external.keyFile;
      if(keyChanged&&!window.confirm("Vorhandenen SSH-Schlüsselpfad für das Sicherungsziel ändern?"))throw Error("Schlüsselwechsel nicht bestätigt");
      const r = await call("PUT", "/config",{...cfg,confirmKeyChange:!!keyChanged}); setCfg(editableBackupConfig(r.config));setRemote(null); await load(); },
  });

  useAdminSave("backup-schedules",{
    label:"Sicherungspläne",value:dbScheduleDraft??undefined,setValue:setDbScheduleDraft,
    baseKey:dbScheduleDraft?"loaded":"loading",enabled:!!dbScheduleDraft,
    save:async()=>{const r=await call("PUT","/database/schedules",dbScheduleDraft);setDbSchedule(r);setDbScheduleDraft(r.config);},
  });

  if (!cfg) return (
    <AdminSection helpId="backup" title="Sicherung" description="Zeigt die Verfügbarkeit der Sicherungsverwaltung für Datenbanken, Dateien und Archiv-Pakete an.">
      <div className="text-sm text-gray-600">{err || "Lade …"}</div>
    </AdminSection>
  );

  const chooseRestore=(role,source=null)=>{
    setDbRestoreRole(role);setDbConfirm("");setDbTrusted(false);setDbDump(null);setDbSha("");setRestoreSource(source);
    if(dbFileInput.current)dbFileInput.current.value="";
    const details=document.getElementById("backup-restore");
    if(details){details.open=true;details.scrollIntoView({block:"start"});}
  };
  const targetReady=!!state?.externalConfigured;
  const savedExternal=state?.config?.external;
  const setup=state?.externalSetup;
  const lastFull=packs.find(item=>item.type==="full"&&item.status==="completed");
  const fullTimestamp=Date.parse(lastFull?.completedAt);
  const completedAge=Number.isFinite(fullTimestamp)?Math.max(0,Math.floor((Date.now()-fullTimestamp)/86400000)):null;
  const currentFullInventory=remote&&!isNewerExternalReceipt(lastFull?.external,remoteCheckedAt);
  const lastFullRemote=lastFull&&currentFullInventory&&remote?.find(entry=>entry.target==="package-full"&&entry.id===lastFull.id);
  const targetSaved=["host","port","user","remoteDir"].every(field=>cfg.external[field]===savedExternal?.[field]);
  const keySaved=cfg.external.keyFile===undefined||cfg.external.keyFile===savedExternal?.keyFile;
  const sameHost=cfg.external.host===savedExternal?.host&&cfg.external.port===savedExternal?.port;
  const gpgEnabled=cfg.external.gpgEnabled!==false;
  const gpgReady=(!gpgEnabled||!!state?.externalGpgRecipient&&setup?.gpgReady!==false)&&gpgEnabled===(savedExternal?.gpgEnabled!==false);
  const tested=targetSaved&&keySaved&&!!setup?.testedAt;
  const configuredPlan=savedExternal?.enabled||Object.entries(dbSchedule?.config??{}).some(([key,plan])=>key.endsWith(":external")&&plan.enabled);
  const automationActive=!!(state?.config?.autoExternal&&!state?.autoDisabledByEnv&&!setup?.recoveryPending&&configuredPlan);
  const steps=[targetSaved&&setup?.targetReady,keySaved&&setup?.keyReady,sameHost&&setup?.hostTrusted,gpgReady,tested,automationActive];
  const nextStep=steps.findIndex(done=>!done);
  const stepHelp=["backup-external","backup-ssh","backup-hostkey","backup-gpg","backup-external","backup-schedules"];
  const step=(index,title,status,children)=><SetupStep number={index+1} title={title} status={status} helpId={stepHelp[index]}
    done={!!steps[index]} current={nextStep===index}>{children}</SetupStep>;
  const copySshKey=()=>act(async()=>{
    const identity=sshIdentity??(await call("GET","/external/ssh/key")).identity;
    if(!identity)throw Error("Kein SSH-Zugangsschlüssel vorhanden.");
    await navigator.clipboard.writeText(identity.publicKey);
  },"Öffentlicher Zugangsschlüssel kopiert.",true);

  const rows=filterBackupInventory(backupInventory({jobs:dbJobs,files:state?.backups,packages:packs,archives,remote,remoteCheckedAt,
    manualJob:state?.manualJob,externalJob:state?.externalJob}),filters);
  const inspectRemote=async()=>setRemote(await call("GET","/external/inventory"));
  const remoteActions=entry=><div key={entry.name} className="flex flex-wrap gap-2">
    <a data-help="backup-inventory.remoteDownload" className="underline" href={API+"/external/inventory/"+encodeURIComponent(entry.name)+"/download"}>
      Extern herunterladen ({entry.encrypted?"GPG":"ohne GPG"})
    </a>
    <button data-help="backup-inventory.deleteExternal" type="button" className="underline text-red-700" disabled={externalDisabled||disabled}
      onClick={()=>{if(window.confirm(`Externe Sicherung ${entry.name} unwiderruflich löschen?`))
        void act(async()=>{await call("DELETE","/external/inventory/"+encodeURIComponent(entry.name));await inspectRemote();},"Externe Sicherung gelöscht.",true);}}>Extern löschen</button>
  </div>;
  const dbActions=job=>{
              const done=job.status==="completed",ext=job.external?.status;
              const del=(scope,text)=>{if(window.confirm(text))void act(async()=>{const r=await call("DELETE","/database/jobs/"+job.id+"?scope="+scope);await refreshDbJobs();return r;},
                scope==="external"?"Externe Kopie gelöscht.":scope==="both"?"Sicherung lokal und extern gelöscht.":"Lokale Sicherung gelöscht.",scope!=="local");};
    return <>{job.journals?.status==="completed"?<span aria-label="Journale zur Sicherung">
                  ETB <a data-help="backup-inventory.journal" className="underline" href={API+"/database/jobs/"+job.id+"/journals/Einsatztagebuch.csv"}>CSV</a>/<a data-help="backup-inventory.journal" className="underline" href={API+"/database/jobs/"+job.id+"/journals/Einsatztagebuch.xlsx"}>Excel</a>
                  {" · "}GB <a data-help="backup-inventory.journal" className="underline" href={API+"/database/jobs/"+job.id+"/journals/Geschaeftsbuch.csv"}>CSV</a>/<a data-help="backup-inventory.journal" className="underline" href={API+"/database/jobs/"+job.id+"/journals/Geschaeftsbuch.xlsx"}>Excel</a>
                </span>:job.journals?.status==="failed"?<span className="text-amber-700">Export fehlgeschlagen</span>:"–"}<div className="flex flex-wrap gap-x-3 gap-y-1 whitespace-nowrap">
                  {done&&job.target!=="webplaces"&&<button data-help="backup-inventory.restore" type="button" className="underline" onClick={()=>chooseRestore(job.target,{id:job.id,group:"jobs",date:job.startedAt})}>Rücksichern</button>}
                  {done&&<a data-help="backup-inventory.download" className="underline" href={API+"/database/jobs/"+job.id+"/download"}>Download</a>}
                  {done&&<button data-help="backup-inventory.sendExternal" type="button" className="underline" disabled={!targetReady||disabled||externalDisabled||ext==="running"} onClick={()=>void act(()=>call("POST","/database/jobs/"+job.id+"/external"),"Externer Auftrag gestartet; Status wird angezeigt.",true)}>Extern übertragen</button>}
                  <button data-help="backup-inventory.deleteLocal" type="button" className="underline text-red-700" disabled={disabled||job.status==="running"||ext==="running"}
                    onClick={()=>del("local",`Lokale Sicherung ${job.target} vom ${fmtDate(job.startedAt)} unwiderruflich löschen?${ext==="completed"?"\n\nDie externe Kopie bleibt erhalten.":""}`)}>Intern löschen</button>
                  {done&&targetReady&&<button data-help="backup-inventory.deleteExternal" type="button" className="underline text-red-700" disabled={externalDisabled||ext==="running"}
                    onClick={()=>del("external",`Externe Kopie der Sicherung ${job.target} vom ${fmtDate(job.startedAt)} auf dem Sicherungsziel unwiderruflich löschen?\n\nDie lokale Sicherung bleibt erhalten.`)}>Extern löschen</button>}
                </div></>;
  };
  const fileActions=b=><div className="flex flex-wrap gap-2">              <a data-help="backup-inventory.download" className="border rounded px-2 py-1" href={`${API}/download/${encodeURIComponent(b.name)}`}>Download</a>
              {targetReady && (
                <button data-help="backup-inventory.sendExternal" type="button" className="border rounded px-2 py-1" disabled={externalDisabled}
                  onClick={() => act(() => call("POST", "/external/send", { name: b.name }), "Externe Übertragung beauftragt.", true)}>Extern senden</button>
              )}
              <button data-help="backup-inventory.deleteLocal" type="button" className="border rounded px-2 py-1 text-red-700" disabled={disabled}
                onClick={() => { if (window.confirm(`Lokale Dateisicherung vom ${fmtDate(b.createdAt)} unwiderruflich löschen?`))
                  act(() => call("DELETE", "/" + encodeURIComponent(b.name)), "Lokale Sicherung gelöscht."); }}>Intern löschen</button>
              {targetReady && (
                <button data-help="backup-inventory.deleteExternal" type="button" className="border rounded px-2 py-1 text-red-700" disabled={externalDisabled}
                  onClick={() => { if (window.confirm(`Externe Kopie der Dateisicherung vom ${fmtDate(b.createdAt)} auf dem Sicherungsziel löschen?\n\nDie lokale Sicherung bleibt erhalten.`))
                    act(() => call("DELETE", "/" + encodeURIComponent(b.name) + "/external"), (r) => r.removed?.length ? "Externe Kopie gelöscht." : "Keine externe Kopie vorhanden.", true); }}>Extern löschen</button>
              )}
              <button data-help="backup-inventory.fileRestore" type="button" className="border rounded px-2 py-1 text-red-700" disabled={disabled}
                onClick={() => {
                  if (!window.confirm(
                    `Rücksicherung aus ${fmtDate(b.createdAt)} durchführen?\n\n` +
                    "Alle in der Sicherung enthaltenen Dateien (Protokoll, Einsatzboard, Aufgaben, Rollen, Konfiguration, Uploads) werden auf diesen Stand zurückgesetzt.\n" +
                    "Dateien, die in der Sicherung nicht vorhanden sind (z. B. später hochgeladene Anhänge), bleiben unverändert erhalten.\n" +
                    "Es wird keine automatische Sicherung davor erzeugt. Falls erforderlich, zuerst manuell sichern.\n\n" +
                    "Während der Rücksicherung (wenige Sekunden) werden Speichervorgänge abgewiesen. Eine laufende Simulation/den Chatbot-Worker vorher anhalten.\n\n" +
                    "Fortfahren?")) return;
                  act(() => call("POST", "/restore", { name: b.name, confirm: true }),
                    (r) => `Rücksicherung abgeschlossen (${r.restored} Dateien). ${r.reauthRequired ? "Bitte Seite neu laden und mit den Zugangsdaten der Sicherung anmelden." : "Bitte Seiten neu laden."}`);
                }}>Wiederherstellen</button>
</div>;
  function startManualBackup(){
    if(packType==="config"){
      void act(async()=>{
        const result=await call("POST","/database/jobs",{target:"config"});
        await refreshDbJobs();
        return result;
      },"Config-Sicherung gestartet.");
      return;
    }
    if(!window.confirm("Paket im Wartungsfenster erstellen? EINFO ist während der Sicherung vorübergehend nicht verfügbar. Nur außerhalb aktiver Stabsarbeit."))return;
    const withoutBootstrap=packType==="full"&&prerequisites?.bootstrapReady===false;
    if(withoutBootstrap&&!window.confirm("Vollpaket ohne Recovery-Bootstrap erstellen? Bei Serververlust ist zur Wiederherstellung ein separat gesicherter, passender Bootstrap erforderlich."))return;
    void act(async()=>{
      const result=await call("POST","/database/packages",{type:packType,confirmMaintenance:true,confirmWithoutBootstrap:withoutBootstrap});
      await refreshPacks();
      return result;
    },"Paketauftrag gestartet.");
  }
  const packageActions=p=>{
    const change=async(method,suffix)=>{
      const result=await call(method,"/database/packages/"+p.id+suffix);
      await refreshPacks();
      return result;
    };
    return <div className="flex flex-wrap gap-2">
      {p.status==="completed"&&<>
        {p.type==="full"&&<span>{p.manifest?.bootstrapIncluded===false?"Recovery eingeschränkt":"Recovery vorbereitet"}</span>}
        <a data-help="backup-inventory.download" className="underline" href={API+"/database/packages/"+p.id+"/download"}>Download</a>
        {p.type!=="operational"&&<button data-help="backup-inventory.restore" type="button" className="underline" onClick={()=>chooseRestore("system",{id:p.id,group:"packages",date:p.startedAt})}>Rücksichern</button>}
        <button data-help="backup-inventory.sendExternal" type="button" className="underline" disabled={!targetReady||externalDisabled||p.external?.status==="running"}
          onClick={()=>act(()=>change("POST","/external"),"Externe Übertragung beauftragt.",true)}>Extern übertragen</button>
        {p.external?.status==="completed"&&<button data-help="backup-inventory.deleteExternal" type="button" className="underline text-red-700" disabled={!targetReady||externalDisabled}
          onClick={()=>{if(window.confirm("Externe Kopie des Pakets unwiderruflich löschen?"))void act(()=>change("DELETE","?scope=external"),"Externe Kopie gelöscht.",true);}}>Extern löschen</button>}
      </>}
      <button data-help="backup-inventory.deleteLocal" type="button" className="underline text-red-700" disabled={disabled||p.status==="running"||p.external?.status==="running"}
        onClick={()=>{if(window.confirm("Lokales Sicherungspaket unwiderruflich löschen?"))void act(()=>change("DELETE","?scope=local"),"Lokales Paket gelöscht.");}}>Intern löschen</button>
    </div>;
  };
  const fileSchedule=dest=>dest==="internal"?{
    enabled:cfg.enabled,normalMinutes:cfg.intervalMinutes,activeMinutes:cfg.activeStabIntervalMinutes,at:cfg.startAt,keep:cfg.keep,onStart:cfg.onStart,onEnd:cfg.onEnd,
  }:{
    enabled:cfg.external.enabled,normalMinutes:cfg.external.intervalMinutes,activeMinutes:cfg.external.activeStabIntervalMinutes,
    at:cfg.external.startAt,keep:cfg.external.keepRemote,onStart:cfg.external.onStart,onEnd:cfg.external.onEnd,
  };
  function editFilePlan(dest,key,value){
    const field=({normalMinutes:"intervalMinutes",activeMinutes:"activeStabIntervalMinutes",at:"startAt",keep:dest==="internal"?"keep":"keepRemote"})[key]??key;
    if(dest==="external")setExt(field,value);
    else setCfg(cur=>({...cur,[field]:value}));
  }

  return (
    <AdminSection helpId="backup" title="Sicherung" description="Verwaltet Sicherungspläne, externe Übertragung und Rücksicherung für die ausgewählten Datenbestände und Dateien.">
      <div className="grid gap-4 text-sm">
        {state?.configError && <div className="text-red-700">{state.configError}</div>}
        {(msg || err) && (
          <div>
            {msg && <div className="text-green-700">{msg}</div>}
            {err && <div className="text-red-700">{err}</div>}
          </div>
        )}




        <div className="grid gap-2 sm:grid-cols-2">
          <div className="rounded border p-2"><strong>Interne Sicherung</strong>
            <div>{state?.config?.autoInternal&&!state?.autoDisabledByEnv?"Automatik aktiv":"Automatik pausiert"}</div>
            <div>Letzter Erfolg: {fmtDate(state?.lastLocalSuccessAt)} · Nächster Dateilauf: {fmtDate(state?.nextRunAt)}</div>
          </div>
          <div className="rounded border p-2"><strong>Externe Sicherung</strong>
            <div>{!targetReady?"Noch nicht eingerichtet":state?.config?.autoExternal&&!state?.autoDisabledByEnv?"Automatik aktiv":"Automatik pausiert"}</div>
            <div>{connectionTest||(tested?"Verbindung geprüft":"Verbindung offen")} · Letzter Datei-Upload: {fmtDate(state?.lastExternalSuccess?.at)}</div>
          </div>
        </div>

        <BackupDetail title="Automatische Sicherungspläne" id="backup-schedules" helpId="backup-schedules" open>
          <div className="flex flex-wrap gap-4">
            <label><input data-help="backup-schedules.autoInternal" type="checkbox" checked={cfg.autoInternal??true} disabled={disabled}
              onChange={e=>setCfg(c=>({...c,autoInternal:e.target.checked}))}/> Interne Automatik</label>
            <label><input data-help="backup-schedules.autoExternal" type="checkbox" checked={cfg.autoExternal??true} disabled={disabled}
              onChange={e=>setCfg(c=>({...c,autoExternal:e.target.checked}))}/> Externe Automatik</label>
            {state?.autoDisabledByEnv&&<span className="text-amber-700">Automatik per BACKUP_AUTO=off gesperrt</span>}
          </div>
          <div className="overflow-auto"><table className="w-full text-left">
            <thead><tr><th>Datenbereich</th><th>Intern</th><th>Extern</th></tr></thead>
            <tbody>{["core","files","config","system"].map(type=><tr key={type} className="border-t">
              <th scope="row" className="p-1">{backupTypes[type]}</th>
              {["internal","external"].map(dest=>{
                const key=type+":"+dest;
                const schedule=type==="files"?fileSchedule(dest):dbScheduleDraft?.[key];
                return <td key={dest} className="p-1">{schedule&&<label>
                  <input data-help="backup-schedules.planEnabled" type="checkbox" checked={schedule.enabled} disabled={disabled} aria-label={backupTypes[type]+(dest==="internal"?" intern":" extern")}
                    onChange={e=>type==="files"?editFilePlan(dest,"enabled",e.target.checked):editSchedule(key,"enabled",e.target.checked)}/>
                  {" "}{schedule.enabled?"Aktiv":"Inaktiv"}</label>}</td>;
              })}
            </tr>)}</tbody>
          </table></div>
          <BackupDetail title="Intervalle und Aufbewahrung" helpId="backup-intervals">
            {["core","files","config","system"].flatMap(type=>["internal","external"].map(dest=>{
              const key=type+":"+dest,value=type==="files"?fileSchedule(dest):dbScheduleDraft?.[key];
              if(!value)return null;
              const receipt=type!=="files"?dbSchedule?.state?.[key]:dest==="internal"?state?.lastRun:state?.lastExternal;
              const next=type!=="files"?dbSchedule?.next?.[key]:dest==="internal"?state?.nextRunAt:state?.nextExternalAt;
              const last=type!=="files"?receipt?.lastSuccess?.at:dest==="internal"?state?.lastLocalSuccessAt:state?.lastExternalSuccess?.at;
              return <fieldset key={key} className="rounded border p-2">
                <legend>{backupTypes[type]} · {dest==="internal"?"intern":"extern"}</legend>
                <ScheduleFields value={value} disabled={disabled} min={type==="files"?(dest==="internal"?1:5):1}
                  max={type==="files"?10080:43200} keepMax={type==="files"?(dest==="internal"?30:100):365}
                  change={(field,next)=>type==="files"?editFilePlan(dest,field,next):editSchedule(key,field,next)}/>
                {type==="files"&&dest==="external"&&<label>Externe Zwischenarchive lokal behalten
                  <input data-help="backup-intervals.keepLocal" type="number" min={1} max={100} className="ml-1 w-20 rounded border p-1" disabled={disabled}
                    value={cfg.external.keepLocal} onChange={e=>setExt("keepLocal",Number(e.target.value))}/>
                </label>}
                <p className="text-gray-600">Letzter Erfolg: {fmtDate(last)} · Nächster Lauf: {fmtDate(next)}
                  {(receipt?.reason||receipt?.error)&&<span className="text-amber-800"> · {receipt.reason||receipt.error}</span>}</p>
              </fieldset>;
            }))}
            <p className="text-gray-600">Systempaket-Termine verwenden ein vorhandenes Paket aus einem bestätigten Wartungsfenster. Geo und Web-Orte können manuell gesichert werden.</p>
          </BackupDetail>
        </BackupDetail>

        <BackupDetail title="Notfallwiederherstellung" id="backup-disaster-recovery" helpId="backup-disaster">
          <dl className="grid gap-1">
            <div><dt className="inline font-medium">Recovery-Bootstrap <AdminPanelHelp helpId="backup-bootstrap" title="Recovery-Bootstrap"/></dt>{" · "}
              <dd className="inline">{prerequisites?.bootstrapReady===true?"Eingerichtet":prerequisites?"Fehlt":"Status ausständig"}</dd></div>
            <div><dt className="inline font-medium">Letztes Vollpaket einschließlich Geo</dt>{" · "}
              <dd className="inline">{lastFull?`${fmtDate(lastFull.completedAt)}${completedAge===null?"":completedAge===0?" · Heute":` · vor ${completedAge} Tagen`} · ${lastFull.manifest?.bootstrapIncluded===false?"Recovery eingeschränkt":"Recovery vorbereitet"}`:"Ausständig"}</dd></div>
            <div><dt className="inline font-medium">Externe Kopie des letzten Vollpakets</dt>{" · "}
              <dd className="inline">{lastFullRemote?"Im externen Bestand bestätigt":currentFullInventory&&lastFull?"Beim letzten Abruf keine Kopie gefunden":
                lastFull?.external?.status==="completed"?`Letzte bestätigte Übertragung am ${fmtDate(lastFull.external.at)}`:"Keine bestätigte Übertragung"}</dd></div>
          </dl>
          {prerequisites?.bootstrapReady===false&&<ol className="list-decimal space-y-1 pl-5">
            <li>Auf einem separaten Recovery-Rechner einen GPG-Schlüssel erzeugen und den privaten Schlüssel sichern.</li>
            <li>Den öffentlichen Schlüssel zum Stabserver übertragen und über den lokalen Root-Wartungszugang den Bootstrap gemäß Installationsanleitung verschlüsseln.</li>
            <li>Ein Vollpaket erstellen und dessen Kopie samt SHA-256 außerhalb des Stabservers ablegen.</li>
          </ol>}
          {recoveryChecks&&<div className="grid gap-2">
            <label><input data-help="backup-disaster.privateKeys" type="checkbox" checked={recoveryChecks.privateKeysConfirmed} disabled={disabled}
              onChange={event=>setRecoveryChecks(current=>({...current,privateKeysConfirmed:event.target.checked}))}/>
              {" "}Private Recovery-Schlüssel separat gesichert</label>
            <label>Letzte erfolgreiche Testwiederherstellung{" "}
              <input data-help="backup-disaster.lastTest" type="date" className="rounded border px-1" value={recoveryChecks.lastSuccessfulTest??""} disabled={disabled}
                onChange={event=>setRecoveryChecks(current=>({...current,lastSuccessfulTest:event.target.value||null}))}/></label>
            <button data-help="backup-disaster.save" type="button" className="w-fit rounded border px-2 py-1" disabled={disabled}
              onClick={()=>act(()=>call("PUT","/disaster-recovery/checks",recoveryChecks),"Notfallvorsorge gespeichert.")}>Bestätigung speichern</button>
          </div>}
          <a data-help="backup-disaster.guide" className="underline" href={API+"/disaster-recovery/guide"}>Notfallanleitung herunterladen</a>
        </BackupDetail>

        <BackupDetail title="Externe Sicherung einrichten" id="backup-external-setup" helpId="backup-external" open>
          {setup?.recoveryPending&&<p role="status" className="text-amber-800">
            Nach der Wiederherstellung wartet die externe Automatik auf einen erfolgreichen Verbindungstest.
            {gpgEnabled&&setup.gpgReady===false&&" Der öffentliche GPG-Empfängerschlüssel fehlt."}
          </p>}
          {tested&&gpgReady&&<p role="status" className="font-medium text-green-800">
            Einrichtung abgeschlossen. Die Verbindung wurde am {fmtDate(setup.testedAt)} geprüft.
          </p>}
          <ol className="grid gap-3">
            {step(0,"Sicherungsziel konfigurieren",steps[0]?"Erledigt":"Offen",<>
              <p>Trage die Zugangsdaten des Sicherungsziels ein und übernimm sie mit „Speichern“.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label>Host<input data-help="backup-external.host" className="w-full rounded border px-2 py-1" value={cfg.external.host} onChange={e=>setExt("host",e.target.value)}/></label>
                <label>Port<input data-help="backup-external.port" type="number" min={1} max={65535} className="w-full rounded border px-2 py-1" value={cfg.external.port} onChange={e=>setExt("port",Number(e.target.value))}/></label>
                <label>Benutzer<input data-help="backup-external.user" className="w-full rounded border px-2 py-1" value={cfg.external.user} onChange={e=>setExt("user",e.target.value)}/></label>
                <label>Zielverzeichnis auf dem externen System<input data-help="backup-external.remoteDir" className="w-full rounded border px-2 py-1" value={cfg.external.remoteDir}
                  onChange={e=>setExt("remoteDir",e.target.value)} placeholder="/srv/backup/einfo"/></label>
              </div>
            </>)}
            {step(1,"Zugangsschlüssel erstellen",steps[1]?"Vorhanden":"Offen",<>
              <p>EINFO verwaltet den privaten Schlüssel. Kopiere den öffentlichen Zugangsschlüssel und hinterlege ihn beim Anbieter für den eingetragenen Benutzer.</p>
              <div className="flex flex-wrap gap-2">
                {steps[1]?<>
                  <button data-help="backup-ssh.copy" type="button" className="rounded border px-2 py-1" disabled={externalDisabled} onClick={copySshKey}>Öffentlichen Zugangsschlüssel kopieren</button>
                  <a data-help="backup-ssh.download" className="rounded border px-2 py-1" href={API+"/external/ssh/key/download"}>Öffentlichen Zugangsschlüssel herunterladen</a>
                </>:<button data-help="backup-ssh.create" type="button" className="rounded border px-2 py-1" disabled={externalDisabled||!steps[0]||!keySaved}
                  onClick={createSshKey}>Zugangsschlüssel erstellen oder wiederverwenden</button>}
              </div>
              <details onToggle={event=>{
                if(event.currentTarget.open&&steps[1]&&!sshIdentity)
                  void act(async()=>setSshIdentity((await call("GET","/external/ssh/key")).identity),null,true);
              }}>
                <summary data-help="backup-ssh.details" className="cursor-pointer">Details anzeigen</summary>
                <label>Pfad zum privaten SSH-Schlüssel
                  <input data-help="backup-ssh.keyFile" className="w-full rounded border px-2 py-1" value={cfg.external.keyFile??savedExternal?.keyFile??""}
                    onChange={e=>setExt("keyFile",e.target.value)}/>
                </label>
                {sshIdentity&&<>
                  <label>Öffentlicher SSH-Schlüssel<textarea data-help="backup-ssh.publicKey" className="block w-full rounded border p-1 font-mono" readOnly value={sshIdentity.publicKey} rows={2}/></label>
                  <p className="break-all font-mono">{sshIdentity.fingerprint}</p>
                </>}
              </details>
            </>)}
            {step(2,"Identität des Zielservers prüfen",steps[2]?"Bestätigt":"Offen",<>
              <p>Rufe den Server-Fingerabdruck ab. Öffne die Details, vergleiche ihn mit einer vertrauenswürdigen Angabe des Anbieters und bestätige ihn.</p>
              <button data-help="backup-hostkey.fetch" type="button" className="rounded border px-2 py-1" disabled={externalDisabled||!steps[0]||!steps[1]}
                onClick={()=>act(async()=>setHostKey((await call("POST","/external/ssh/host",hostTarget())).hostKey),null,true)}>Server-Fingerabdruck abrufen</button>
              {hostKey&&hostKey.host===cfg.external.host.trim().toLowerCase()&&hostKey.port===Number(cfg.external.port)&&
                <details>
                  <summary data-help="backup-hostkey.details" className="cursor-pointer">Details anzeigen</summary>
                  <p className="break-all font-mono">{hostKey.host}:{hostKey.port} · {hostKey.type} · {hostKey.fingerprint}</p>
                  <p className="break-all font-mono text-xs">{hostKey.publicKey}</p>
                  <button data-help="backup-hostkey.confirm" type="button" className="rounded border px-2 py-1" disabled={externalDisabled} onClick={confirmHostKey}>Geprüften Fingerabdruck bestätigen</button>
                </details>}
            </>)}
            {step(3,"Zusätzliche Dateiverschlüsselung",steps[3]?(gpgEnabled?"Eingerichtet":"Übersprungen"):"Optional",<>
              <label className="block"><input data-help="backup-gpg.enabled" type="checkbox" checked={gpgEnabled} disabled={externalDisabled}
                onChange={event=>setExt("gpgEnabled",event.target.checked)}/> Externe Sicherungsdateien mit GPG verschlüsseln</label>
              {gpgEnabled?<>
                <p>Importiere den öffentlichen GPG-Schlüssel. Bewahre den privaten Entschlüsselungsschlüssel auf dem Recovery-Rechner auf.</p>
                {state?.externalGpgRecipient&&<details><summary data-help="backup-gpg.details" className="cursor-pointer">Details anzeigen</summary>
                  <p className="break-all font-mono">{state.externalGpgRecipient}</p></details>}
                <label className="block">Öffentlicher GPG-Schlüssel (.asc)
                  <input data-help="backup-gpg.file" ref={gpgInput} type="file" accept=".asc,.pgp,application/pgp-keys,text/plain" disabled={externalDisabled}
                    className="block" onChange={event=>setGpgKeyFile(event.target.files?.[0]??null)}/>
                </label>
                <button data-help="backup-gpg.import" className="rounded border px-2 py-1" type="button" disabled={externalDisabled||!gpgKeyFile}
                  onClick={importGpgKey}>GPG-Empfänger importieren und speichern</button>
              </>:<p role="status" className="text-amber-800">Sicherheitshinweis: SSH/SFTP verschlüsselt die Übertragung. Die Sicherungsdateien liegen am externen Ziel unverschlüsselt.</p>}
              {gpgEnabled!==(savedExternal?.gpgEnabled!==false)&&<p>Übernimm den gewählten Modus mit „Speichern“.</p>}
            </>)}
            {step(4,"Verbindung testen",steps[4]?"Erfolgreich":"Offen",<>
              <p>Prüfe SSH-Anmeldung, Schreibberechtigung und die sichere Übertragung einer Testdatei mit SHA-256.</p>
              <button data-help="backup-external.test" type="button" className="w-fit rounded border px-3 py-1" disabled={externalDisabled||!steps.slice(0,4).every(Boolean)}
                onClick={()=>act(async()=>{
                  setConnectionTest("Verbindung wird geprüft …");
                  try{const result=await call("POST","/external/test",{});setConnectionTest("");return result;}
                  catch(error){setConnectionTest("Verbindung fehlgeschlagen");throw error;}
                },"SSH-Anmeldung, Schreibzugriff und SHA-256 der Testdatei geprüft.",true)}>Verbindung testen</button>
            </>)}
            {step(5,"Automatische externe Sicherung aktivieren",steps[5]?"Aktiv":"Offen",<>
              <p>Aktiviere die externe Automatik und wähle unter „Automatische Sicherungspläne“ mindestens einen externen Zeitplan. Übernimm die Änderungen mit „Speichern“.</p>
              <label><input data-help="backup-external.autoWizard" type="checkbox" checked={cfg.autoExternal??true} disabled={externalDisabled||!tested}
                onChange={event=>setCfg(current=>({...current,autoExternal:event.target.checked}))}/> Externe Automatik im Assistenten</label>
              <p><a data-help="backup-external.toSchedules" className="underline" href="#backup-schedules">Zu den automatischen Sicherungsplänen</a></p>
              <div className="text-gray-600">
                <div>Letzter erfolgreicher Upload: {fmtDate(state?.lastExternalSuccess?.at)}</div>
                {state?.lastExternal?.ok===false&&<div className="text-amber-700">Letzter Fehler: {state.lastExternal.error}</div>}
                <div>Nächste externe Sicherung: {fmtDate(state?.nextExternalAt)}</div>
              </div>
            </>)}
          </ol>
        </BackupDetail>
        <BackupDetail title="Vorhandene Sicherungen" helpId="backup-inventory" open>
          <div className="flex flex-wrap gap-3">
            <label>Sicherungsart <select data-help="backup-inventory.type" aria-label="Sicherungsart" value={filters.type} onChange={e=>setFilters(f=>({...f,type:e.target.value}))}
              className="rounded border p-1"><option value="">Alle</option>
              {Object.entries(backupTypes).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
            <label>Speicherort <select data-help="backup-inventory.location" value={filters.location} onChange={e=>setFilters(f=>({...f,location:e.target.value}))}
              className="rounded border p-1"><option value="">Alle</option><option value="internal">Intern</option><option value="external">Extern</option></select></label>
            <label>Datum <select data-help="backup-inventory.order" value={filters.descending?"new":"old"} onChange={e=>setFilters(f=>({...f,descending:e.target.value==="new"}))}
              className="rounded border p-1"><option value="new">Neueste zuerst</option><option value="old">Älteste zuerst</option></select></label>
          </div>
          <button data-help="backup-inventory.remote" type="button" className="w-fit rounded border px-2 py-1" disabled={!targetReady||externalDisabled}
            onClick={()=>act(inspectRemote,"Externer Bestand geprüft.",true)}>Externen Bestand abrufen</button>
          {remote&&<p className="text-gray-600">Externer Bestand aus dem letzten Abruf. GPG-verschlüsselte Archive vor der Wiederherstellung auf dem Recovery-Rechner entschlüsseln.</p>}
          {!rows.length?<p className="text-gray-600">Keine passenden Sicherungen.</p>:
            <div className="overflow-auto"><table className="w-full border-collapse text-left text-xs" aria-label="Vorhandene Sicherungen">
              <thead><tr className="bg-gray-50">{["Sicherungsart","Erstellt","Datenstand","Größe","Auslöser","Intern","Extern","Aktionen"].map(label=><th key={label} className="p-1">{label}</th>)}</tr></thead>
              <tbody>{rows.map(row=><tr key={row.source+":"+row.id} data-job-id={row.source==="database"?row.id:undefined} className="border-b align-top">
                <td className="p-1">{backupTypes[row.type]}</td><td className="p-1">{fmtDate(row.date)}</td><td className="p-1">{fmtDate(row.dataAt)}</td>
                <td className="p-1">{Number.isFinite(row.bytes)?fmtSize(row.bytes):"–"}</td><td className="p-1">{KIND[row.kind]??row.kind}</td>
                <td className="p-1">{labels[row.status]??row.status}{row.details?.reason&&<div>{row.details.reason}</div>}{row.details?.auditIncomplete&&<div>Abschluss-Audit fehlt</div>}</td>
                <td className="p-1">{row.external?(labels[row.external.status]??row.external.status):"–"}{row.external?.reason&&<div>{row.external.reason}</div>}</td>
                <td className="p-1">{row.source==="database"?dbActions(row.details):row.source==="file"?fileActions(row.details):
                  row.source==="package"?packageActions(row.details):row.source==="remote"?remoteActions(row.details):row.source==="archive"?<a data-help="backup-inventory.download" className="underline" href={API+"/archive-package/"+row.id+"/download"}>Download</a>:null}
                  {row.remoteCopies?.map(remoteActions)}</td>
              </tr>)}</tbody>
            </table></div>}
        </BackupDetail>
        <BackupDetail title="Manuelle Sicherung" helpId="backup-manual">
          <div className="grid gap-2 sm:grid-cols-3">{dbStatus.map(db=><div key={db.role} className="border rounded p-2">
            <strong>{db.role.toUpperCase()} · {db.database}</strong>
            <div className={db.ready?"text-green-700":"text-red-700"}>{db.ready?"Bereit":db.error}</div>
            {db.host&&<div>{db.host}:{db.port}</div>}
            {db.ready&&<div>PostgreSQL {db.version} · Schema {db.schemaVersion} · {fmtSize(Number(db.bytes))}</div>}
          </div>)}</div>
          <p className="text-gray-600">Automatische Core- und Dateisicherungen laufen im Stabsbetrieb weiter. Manuelle Pakete benötigen ein bestätigtes Wartungsfenster.</p>
          <div className="flex flex-wrap items-center gap-2">
            <label>Art der manuellen Sicherung{" "}
              <select data-help="backup-manual.type" aria-label="Art der manuellen Sicherung" className="rounded border p-1" value={packType}
                onChange={event=>setPackType(event.target.value)} disabled={disabled}>
                <option value="operational">Operatives Paket – Core und Dateien</option>
                <option value="config">Config – Einstellungen</option>
                <option value="full">Vollpaket – einschließlich Geo</option>
              </select>
            </label>
            <button data-help="backup-manual.start" type="button" className="rounded border px-3 py-1" onClick={startManualBackup}
              disabled={disabled||state?.busy||state?.externalBusy||dbJobs.some(job=>job.status==="running")||
                packs.some(pack=>pack.status==="running")||prerequisites&&!prerequisites.inactiveStaff||
                packType!=="config"&&prerequisites&&!prerequisites.maintenanceAvailable}>Sicherung starten</button>
          </div>
          {prerequisites?.bootstrapReady===false&&packType==="full"&&
            <p className="text-amber-800">Der geschützte Recovery-Bootstrap fehlt. Vollpakete können mit zusätzlicher Bestätigung erstellt werden.</p>}
          {prerequisites?.inactiveStaff===false&&<p className="text-amber-800">Manuelle Sicherungen benötigen einen verifiziert inaktiven Stab.</p>}

        </BackupDetail>
        <BackupDetail id="backup-restore" title="Rücksicherung" helpId="backup-restore">
          <label>Rücksicherungsziel
            <select data-help="backup-restore.target" className="border rounded ml-2 px-2 py-1" value={dbRestoreRole} disabled={disabled} onChange={e=>chooseRestore(e.target.value)}>
              <option value="core">Core</option><option value="config">Config</option><option value="geo">Geo</option><option value="system">System-/Vollpaket (Core, Config, Dateien, optional Geo)</option>
            </select>
          </label>
            {restoreSource&&<p>Lokale Sicherung ausgewählt · {fmtDate(restoreSource.date)}
              <button data-help="backup-restore.otherFile" type="button" className="ml-2 underline" disabled={disabled} onClick={()=>chooseRestore(dbRestoreRole)}>Andere Datei verwenden</button>
            </p>}
          {dbTargetState?.disconnectedRequests>0&&<div role="status" className="rounded border border-amber-300 p-2 text-amber-900">
            {dbTargetState.disconnectedRequests} getrennte API-Anfrage(n) laufen noch. Die Rücksicherung kann beginnen, sobald diese Vorgänge abgeschlossen sind.
            <button data-help="backup-restore.refresh" type="button" className="ml-2 underline" onClick={refreshDbTarget}>Status aktualisieren</button>
          </div>}
          {dbTarget?.enabled ? <>
            <div>Rücksicherungsziel: <strong>{dbTarget.target}</strong></div>
            <p className="text-red-700 font-medium">Sämtliche bisherigen Daten und Objekte werden ersetzt. {dbRestoreRole==="system"?"Nur ein vertrauenswürdiges Paket derselben Installation verwenden. Ein Vollpaket ersetzt zusätzlich Geo und erfordert dessen Restore-Freigabe.":"Nur einen selbst erstellten, vertrauenswürdigen EINFO-Custom-Dump verwenden."} Während der Rücksicherung steht EINFO nicht zur Verfügung.</p>
            {!restoreSource&&<input data-help="backup-restore.file" ref={dbFileInput} type="file" accept={dbRestoreRole==="system"?".tar":".dump,.dmp"} disabled={disabled} onChange={e => { setDbDump(e.target.files?.[0] || null); setDbTrusted(false); setDbConfirm("");setDbSha(""); }} />}
            <label className="flex items-center gap-2"><input data-help="backup-restore.trusted" type="checkbox" checked={dbTrusted} disabled={disabled} onChange={e => setDbTrusted(e.target.checked)} /> Ich bestätige die vertrauenswürdige Herkunft der Sicherung.</label>
            {dbRestoreRole==="system"&&<label>SHA-256 aus der unabhängigen Sicherungsinformation<input data-help="backup-restore.sha" className="border rounded px-2 py-1 block w-full" value={dbSha} disabled={disabled} onChange={e=>setDbSha(e.target.value.trim().toLowerCase())}/></label>}
            <label>Zur Bestätigung des vollständigen Verlusts der bisherigen Inhalte den Datenbanknamen eingeben:
              <input data-help="backup-restore.confirm" className="border rounded px-2 py-1 block" aria-label="Zieldatenbank bestätigen" value={dbConfirm} disabled={disabled} onChange={e => setDbConfirm(e.target.value)} />
            </label>
            {dbTarget.maintenance && !dbRestoring && <div role="status" className="text-amber-700">Wartungsmodus aktiv. Bei dauerhaftem Zustand Datenbankadministrator kontaktieren.</div>}
            {dbRestoring && <div role="status" className="text-amber-700">Upload und Rücksicherung laufen. Bitte warten und Seite nicht schließen.</div>}
            <button data-help="backup-restore.start" type="button" className="border rounded px-3 py-1" disabled={disabled || (!dbDump&&!restoreSource) || (dbRestoreRole==="system"&&!/^[a-f0-9]{64}$/.test(dbSha)) || !dbTrusted || dbConfirm !== dbTarget.target || dbTarget.maintenance || state?.busy || state?.externalBusy}
              onClick={() => {
                if (!window.confirm(`Alle bisherigen Inhalte von ${dbTarget.target} unwiderruflich durch diese Sicherung ersetzen?`)) return;
                setDbRestoring(true);
                void act(async () => {
                  const uploadUrl=databaseRestoreUrl(API,dbTarget.target,dbConfirm===dbTarget.target,dbTrusted,dbRestoreRole,dbSha);
                  const url=restoreSource?`${API}/database/${restoreSource.group}/${encodeURIComponent(restoreSource.id)}/restore?${uploadUrl.split("?")[1]}`:uploadUrl;
                  const response=await fetch(url,{method:"POST",credentials:"include",
                    ...(!restoreSource?{headers:{"Content-Type":"application/octet-stream"},body:dbDump}:{})});
                  const data = await databaseRestoreResult(response);
                  setDbDump(null); setDbTrusted(false); setDbConfirm("");setDbSha("");setRestoreSource(null);
                  if(dbFileInput.current) dbFileInput.current.value = "";
                  return data;
                }, r => `Rücksicherung in ${r.target} erfolgreich. EINFO ist wieder verfügbar.`).finally(async () => { await refreshDbTarget(); setDbRestoring(false); });
              }}>{dbRestoreRole==="system"?"Systempaket rücksichern":"Gesamte DB rücksichern"}</button>
          </> : <div role="status" className="space-y-1 rounded border border-amber-300 p-2 text-amber-900">
            <strong>SQL-Rücksicherung gesperrt</strong>
            <p>{dbTargetState?.maintenance?"Der Wartungsmodus für die Rücksicherung ist aktiv." :
              dbTargetState?"Der Restore-Dienst hat dieses Ziel derzeit nicht freigegeben." :
              dbTargetError===401||dbTargetError===403?"Die Abfrage erfordert eine gültige Admin-Anmeldung. Melde dich erneut als Admin an." :
              dbTargetError===404?"Die Restore-Statusroute fehlt (HTTP 404). Prüfe den laufenden EINFO-Serverstand und die Weiterleitung." :
              dbTargetError===503?"Die Statusabfrage ist vorübergehend nicht verfügbar (HTTP 503). Prüfe den Wartungs- und Dienststatus." :
              dbTargetError==="timeout"?"Der Server hat die Restore-Statusabfrage nicht rechtzeitig beantwortet." :
              typeof dbTargetError==="number"?`Die Statusabfrage ist fehlgeschlagen (HTTP ${dbTargetError}).` :
              dbTargetError?"Der Status der Restore-Freigabe konnte nicht gelesen werden.":"Restore-Freigabe wird geprüft …"}</p>
            <button data-help="backup-restore.recheck" type="button" className="underline" onClick={refreshDbTarget}>Restore-Status erneut prüfen</button>
            <p>Bei einer Störung den Dienststatus und die technischen Logs prüfen. Siehe Installationshandbuch unter PostgreSQL-Rücksicherung.</p>
          </div>}
        <section className="grid gap-2">
          <div className="font-medium">Rücksicherung von diesem PC</div>
          <div className="text-gray-600">Eine heruntergeladene ESAS-Sicherung (.tar.gz) auswählen. Es wird keine automatische Sicherung des aktuellen Stands erstellt. Nach Rücksicherung des Benutzerbestands ist eine erneute Anmeldung erforderlich.</div>
          <input data-help="backup-restore.pcFile" ref={uploadInput} type="file" accept=".tar.gz,.tgz,application/gzip"
            aria-label="Lokale ESAS-Sicherungsdatei" disabled={disabled}
            onChange={(e) => setUploadFile(e.target.files?.[0] || null)} />
          {uploadFile && <div>{uploadFile.name} · {fmtSize(uploadFile.size)}</div>}
          <button data-help="backup-restore.pcUpload" type="button" className="border rounded px-3 py-1 text-red-700"
            disabled={disabled || !uploadFile || !uploadFile.size}
            onClick={() => {
              if (!window.confirm(`Rücksicherung aus ${uploadFile.name} durchführen?\n\nEnthaltene Dateien werden überschrieben. Es wird keine automatische Sicherung davor erzeugt. Laufende Simulation/Chatbot-Worker vorher anhalten.\n\nFortfahren?`)) return;
              act(async () => {
                const r = await fetch(`${API}/restore-upload?confirm=true`, {
                  method: "POST", credentials: "include",
                  headers: { "Content-Type": "application/octet-stream" },
                  body: uploadFile,
                });
                let data;
                try { data = await r.json(); } catch { throw new Error(`Upload/Rücksicherung fehlgeschlagen (HTTP ${r.status})`); }
                if (!r.ok || data?.ok !== true) throw new Error(data?.error || "Rücksicherung fehlgeschlagen");
                setUploadFile(null);
                if (uploadInput.current) uploadInput.current.value = "";
                return data;
              }, (r) => `Rücksicherung abgeschlossen (${r.restored} Dateien). ${r.reauthRequired ? "Bitte Seite neu laden und mit den Zugangsdaten der Sicherung anmelden." : "Bitte Seiten neu laden."}`);
            }}>Datei hochladen und wiederherstellen</button>
        </section>
        </BackupDetail>




      </div>
    </AdminSection>
  );
}
