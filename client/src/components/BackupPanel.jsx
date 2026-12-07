// client/src/components/BackupPanel.jsx
// Adminpanel: automatische Sicherung (Intervall, Aufbewahrung), Liste der Sicherungen mit Rücksicherung,
// Download und externe Sicherung per SFTP/SSH.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { databaseRestoreUrl, databaseRestoreResult } from "./databaseRestore.mjs";
import { AdminSection, useAdminSave } from "./admin/AdminSave.jsx";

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
const KIND = { auto: "automatisch", manual: "manuell", external: "für externen Upload", "pre-restore": "vor Rücksicherung" };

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
  const [dbRestoreRole,setDbRestoreRole]=useState("core");
  const dbTarget={...(dbRestoreRole==="system"?dbTargetState?.system:dbTargetState?.targets?.find(t=>t.role===dbRestoreRole)),maintenance:dbTargetState?.maintenance};
  const [dbBackupTarget,setDbBackupTarget]=useState("core");
  const [dbJobs,setDbJobs]=useState([]);
  const [dbStatus,setDbStatus]=useState([]);
  const [packs,setPacks]=useState([]);
  const [packType,setPackType]=useState("operational");
  const refreshPacks=useCallback(async()=>{try{setPacks((await call("GET","/database/packages")).packages||[]);}catch{}},[]);
  useEffect(()=>{refreshPacks();const timer=setInterval(refreshPacks,3000);return()=>clearInterval(timer);},[refreshPacks]);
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
  const [dbTrusted, setDbTrusted] = useState(false);
  const [dbConfirm, setDbConfirm] = useState("");
  const [dbRestoring, setDbRestoring] = useState(false);
  const dbFileInput = useRef(null);
  // Ignore older poll responses that arrive after the final restore status.
  const targetRequest = useRef(0);
  const refreshDbTarget = useCallback(async () => {
    const request = ++targetRequest.current;
    try {
      const target = await call("GET", "/database/restore-target");
      if (request === targetRequest.current) setDbTarget(target);
    } catch {
      if (request === targetRequest.current) setDbTarget(null);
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
    try { const r = await fn(); if (okMsg) setMsg(typeof okMsg === "function" ? okMsg(r) : okMsg); if (!r?.reauthRequired) await load(); }
    catch (e) { setErr(e.message || "Fehler"); await load(); }
    finally { setActionBusy(false); }
  };

  const setExt = (k,v) => {
    if(k==="host"||k==="port")setHostKey(null);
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
    save: async () => { setErr(""); setMsg(""); const r = await call("PUT", "/config", cfg); setCfg(editableBackupConfig(r.config)); await load(); },
  });

  if (!cfg) return (
    <AdminSection title="Sicherung" description="Zeigt die Verfügbarkeit der Sicherungsverwaltung für Datenbanken, Dateien und Archiv-Pakete an.">
      <div className="text-sm text-gray-600">{err || "Lade …"}</div>
    </AdminSection>
  );

  return (
    <AdminSection title="Sicherung (automatisch, Rücksicherung, extern)" description="Verwaltet Sicherungspläne, externe Übertragung und Rücksicherung für die ausgewählten Datenbestände und Dateien.">
      <div className="grid gap-4 text-sm">
        {state?.configError && <div className="text-red-700">{state.configError}</div>}
        {(msg || err) && (
          <div>
            {msg && <div className="text-green-700">{msg}</div>}
            {err && <div className="text-red-700">{err}</div>}
          </div>
        )}

        <section className="grid gap-2 border rounded p-3">
          <div className="font-medium">PostgreSQL – getrennte Datenbank-Sicherungen</div>
          <div className="grid gap-2 sm:grid-cols-3">{dbStatus.map(db=><div key={db.role} className="border rounded p-2">
            <strong>{db.role.toUpperCase()} · {db.database}</strong>
            <div className={db.ready?"text-green-700":"text-red-700"}>{db.ready?"Bereit":db.error}</div>
            {db.host&&<div>{db.host}:{db.port}</div>}
            {db.ready&&<div>PostgreSQL {db.version} · Schema {db.schemaVersion} · {fmtSize(Number(db.bytes))}</div>}
          </div>)}</div>
          <div className="text-gray-600">Jede Datenbank wird getrennt gesichert. Geo und bestätigte Web-Orte ausschließlich manuell. Die operative Core-Sicherung läuft auch bei aktivem Stab (niedrige Priorität, Intervall „aktiv“) und enthält zusätzlich Einsatztagebuch und Geschäftsbuch als CSV und Excel. Config-Sicherungen werden bei aktivem Stab verschoben. Ein Web-Orte-Export ist kein vollständiger Geo-Dump. Der getrennte Reimport bestätigter Web-Orte ist eine lokale, bestätigte Wartungsaktion (script/reimportWebPlaces.sh); kein vollständiger DB-Restore.</div>
          <div className="flex flex-wrap gap-2 items-center">
            <label>Datenbestand
              <select className="border rounded ml-2 px-2 py-1" value={dbBackupTarget} onChange={e=>setDbBackupTarget(e.target.value)} disabled={disabled}>
                <option value="core">Core – operative SQL-Daten</option>
                <option value="config">Config – Konfiguration und Stammdaten</option>
                <option value="geo">Geo – Geodaten und Web-Orte (vollständig)</option>
                <option value="webplaces">Bestätigte Web-Orte (Teil-Export)</option>
              </select>
            </label>
            <button type="button" className="border rounded px-3 py-1" disabled={disabled || state?.busy || state?.externalBusy || dbJobs.some(j=>j.status==="running")}
              onClick={()=>void act(async()=>{const r=await call("POST","/database/jobs",{target:dbBackupTarget});await refreshDbJobs();return r;},"Sicherungsauftrag gestartet. Status wird aktualisiert.")}>Sicherung starten</button>
          </div>
          {dbJobs.length>0 && <div className="overflow-x-auto"><table className="w-full text-xs border-collapse" aria-label="Datenbanksicherungen">
            <thead><tr className="text-left border-b bg-gray-50">
              <th className="px-2 py-1">Bestand</th><th className="px-2 py-1">Gestartet</th><th className="px-2 py-1">Status</th>
              <th className="px-2 py-1">Größe · Datenstand</th><th className="px-2 py-1">Journale</th><th className="px-2 py-1">Extern</th><th className="px-2 py-1">Aktionen</th>
            </tr></thead>
            <tbody>{dbJobs.slice(0,50).map(job=>{
              const done=job.status==="completed",ext=job.external?.status;
              const del=(scope,text)=>{if(window.confirm(text))void act(async()=>{const r=await call("DELETE","/database/jobs/"+job.id+"?scope="+scope);await refreshDbJobs();return r;},
                scope==="external"?"Externe Kopie gelöscht.":scope==="both"?"Sicherung lokal und extern gelöscht.":"Lokale Sicherung gelöscht.",scope!=="local");};
              return <tr key={job.id} className="border-b align-top" data-job-id={job.id}>
                <td className="px-2 py-1 font-medium">{job.target}</td>
                <td className="px-2 py-1 whitespace-nowrap">{fmtDate(job.startedAt)}</td>
                <td className="px-2 py-1">{({running:"läuft",completed:"fertig",deferred:"verschoben",failed:"fehlgeschlagen",interrupted:"unterbrochen"})[job.status]||job.status}
                  {job.auditIncomplete&&<div className="text-amber-700">Abschluss-Audit fehlt</div>}</td>
                <td className="px-2 py-1 whitespace-nowrap">{done?<>{fmtSize(job.manifest.bytes)} · {fmtDate(job.manifest.completedAt)}</>:"–"}</td>
                <td className="px-2 py-1 whitespace-nowrap">{job.journals?.status==="completed"?<span aria-label="Journale zur Sicherung">
                  ETB <a className="underline" href={API+"/database/jobs/"+job.id+"/journals/Einsatztagebuch.csv"}>CSV</a>/<a className="underline" href={API+"/database/jobs/"+job.id+"/journals/Einsatztagebuch.xlsx"}>Excel</a>
                  {" · "}GB <a className="underline" href={API+"/database/jobs/"+job.id+"/journals/Geschaeftsbuch.csv"}>CSV</a>/<a className="underline" href={API+"/database/jobs/"+job.id+"/journals/Geschaeftsbuch.xlsx"}>Excel</a>
                </span>:job.journals?.status==="failed"?<span className="text-amber-700">Export fehlgeschlagen</span>:"–"}</td>
                <td className="px-2 py-1">{ext?({running:"läuft",completed:"übertragen",deferred:"verschoben",failed:"fehlgeschlagen",interrupted:"unterbrochen",deleted:"gelöscht"})[ext]||ext:"–"}</td>
                <td className="px-2 py-1"><div className="flex flex-wrap gap-x-3 gap-y-1 whitespace-nowrap">
                  {done&&<a className="underline" href={API+"/database/jobs/"+job.id+"/download"}>Download</a>}
                  {done&&<button type="button" className="underline" disabled={disabled||externalDisabled||ext==="running"} onClick={()=>void act(()=>call("POST","/database/jobs/"+job.id+"/external"),"Externer Auftrag gestartet; Status wird angezeigt.",true)}>Extern übertragen</button>}
                  <button type="button" className="underline text-red-700" disabled={disabled||job.status==="running"||ext==="running"}
                    onClick={()=>del("local",`Lokale Sicherung ${job.target} vom ${fmtDate(job.startedAt)} unwiderruflich löschen?${ext==="completed"?"\n\nDie externe Kopie bleibt erhalten.":""}`)}>Intern löschen</button>
                  {done&&cfg.external.enabled&&<button type="button" className="underline text-red-700" disabled={externalDisabled||ext==="running"}
                    onClick={()=>del("external",`Externe Kopie der Sicherung ${job.target} vom ${fmtDate(job.startedAt)} auf dem Sicherungsziel unwiderruflich löschen?\n\nDie lokale Sicherung bleibt erhalten.`)}>Extern löschen</button>}
                </div></td>
              </tr>;})}</tbody>
          </table></div>}
          <label>Rücksicherungsziel
            <select className="border rounded ml-2 px-2 py-1" value={dbRestoreRole} disabled={disabled} onChange={e=>{setDbRestoreRole(e.target.value);setDbConfirm("");setDbTrusted(false);setDbDump(null);setDbSha("");if(dbFileInput.current)dbFileInput.current.value="";}}>
              <option value="core">Core</option><option value="config">Config</option><option value="geo">Geo</option><option value="system">System-/Vollpaket (Core, Config, Dateien, optional Geo)</option>
            </select>
          </label>
          {dbTarget?.enabled ? <>
            <div>Rücksicherungsziel: <strong>{dbTarget.target}</strong></div>
            <p className="text-red-700 font-medium">Sämtliche bisherigen Daten und Objekte werden ersetzt. {dbRestoreRole==="system"?"Nur ein vertrauenswürdiges Paket derselben Installation verwenden. Ein Vollpaket ersetzt zusätzlich Geo und erfordert dessen Restore-Freigabe.":"Nur einen selbst erstellten, vertrauenswürdigen EINFO-Custom-Dump verwenden."} Während der Rücksicherung steht EINFO nicht zur Verfügung.</p>
            <input ref={dbFileInput} type="file" accept={dbRestoreRole==="system"?".tar":".dump,.dmp"} disabled={disabled} onChange={e => { setDbDump(e.target.files?.[0] || null); setDbTrusted(false); setDbConfirm("");setDbSha(""); }} />
            <label className="flex items-center gap-2"><input type="checkbox" checked={dbTrusted} disabled={disabled} onChange={e => setDbTrusted(e.target.checked)} /> Ich bestätige die vertrauenswürdige Herkunft der Sicherung.</label>
            {dbRestoreRole==="system"&&<label>SHA-256 aus der unabhängigen Sicherungsinformation<input className="border rounded px-2 py-1 block w-full" value={dbSha} disabled={disabled} onChange={e=>setDbSha(e.target.value.trim().toLowerCase())}/></label>}
            <label>Zur Bestätigung des vollständigen Verlusts der bisherigen Inhalte den Datenbanknamen eingeben:
              <input className="border rounded px-2 py-1 block" aria-label="Zieldatenbank bestätigen" value={dbConfirm} disabled={disabled} onChange={e => setDbConfirm(e.target.value)} />
            </label>
            {dbTarget.maintenance && !dbRestoring && <div role="status" className="text-amber-700">Wartungsmodus aktiv. Bei dauerhaftem Zustand Datenbankadministrator kontaktieren.</div>}
            {dbRestoring && <div role="status" className="text-amber-700">Upload und Rücksicherung laufen. Bitte warten und Seite nicht schließen.</div>}
            <button type="button" className="border rounded px-3 py-1" disabled={disabled || !dbDump || (dbRestoreRole==="system"&&!/^[a-f0-9]{64}$/.test(dbSha)) || !dbTrusted || dbConfirm !== dbTarget.target || dbTarget.maintenance || state?.busy || state?.externalBusy}
              onClick={() => {
                if (!window.confirm(`Alle bisherigen Inhalte von ${dbTarget.target} unwiderruflich durch diese Sicherung ersetzen?`)) return;
                setDbRestoring(true);
                void act(async () => {
                  const url = databaseRestoreUrl(API, dbTarget.target, dbConfirm === dbTarget.target, dbTrusted, dbRestoreRole,dbSha);
                  const response = await fetch(url, {method:"POST",credentials:"include",headers:{"Content-Type":"application/octet-stream"},body:dbDump});
                  const data = await databaseRestoreResult(response);
                  setDbDump(null); setDbTrusted(false); setDbConfirm("");setDbSha("");
                  if(dbFileInput.current) dbFileInput.current.value = "";
                  return data;
                }, r => `Rücksicherung in ${r.target} erfolgreich. EINFO ist wieder verfügbar.`).finally(async () => { await refreshDbTarget(); setDbRestoring(false); });
              }}>{dbRestoreRole==="system"?"Systempaket rücksichern":"Gesamte DB rücksichern"}</button>
          </> : <div role="status" className="text-amber-800 border border-amber-300 rounded p-2"><strong>SQL-Rücksicherung gesperrt</strong><p>{dbTargetState ? "Der serverseitige Restore-Dienst für dieses Ziel ist nicht verfügbar oder deaktiviert." : "Der Status der Restore-Freigabe konnte nicht geladen werden."}</p><p>Das Fullsetup richtet den getrennten Restore-Dienst automatisch ein. Kein erneutes Einrichten von SQL-Zugangsdaten erforderlich. Bei einer Störung den Dienststatus und die technischen Logs prüfen.</p><p>Siehe Installationshandbuch, Abschnitt PostgreSQL-Rücksicherung. Sicherungen und Downloads bleiben verfügbar.</p></div>}
        </section>

        <section className="border rounded p-3 grid gap-2">
          <div className="font-medium">Zusammengehörige Sicherungspakete</div>
          <p className="text-gray-600">Nur im ausdrücklich bestätigten Wartungsfenster außerhalb der Stabsarbeit. Das Systempaket enthält geschützten Bootstrap; für alle Pakete sind die einzelnen Datenbank- und Dateistände ausgewiesen.</p>
          <select className="border rounded p-1" value={packType} onChange={e=>setPackType(e.target.value)} disabled={disabled}>
            <option value="operational">Operativ (Core und Dateien)</option>
            <option value="system">System ohne Geo (Core, Config, Dateien, Bootstrap)</option>
            <option value="full">Vollständig inklusive Geo – ausschließlich manuell</option>
          </select>
          <button className="border rounded px-3 py-1" disabled={disabled||state?.busy||state?.externalBusy||packs.some(p=>p.status==="running")}
            onClick={()=>{if(window.confirm("Paket im Wartungsfenster erstellen? EINFO ist während der Sicherung vorübergehend nicht verfügbar. Nur außerhalb aktiver Stabsarbeit."))void act(async()=>{const r=await call("POST","/database/packages",{type:packType,confirmMaintenance:true});await refreshPacks();return r;},"Paketauftrag gestartet.");}}>Paket starten</button>
          {packs.map(p=><div key={p.id} className="flex flex-wrap gap-2"><strong>{p.type}</strong><span>{fmtDate(p.startedAt)} – {p.status}</span>
            {p.status==="completed"&&<><a className="underline" href={API+"/database/packages/"+p.id+"/download"}>Paket herunterladen ({fmtSize(p.bytes)})</a>
              <button className="underline" disabled={disabled||externalDisabled} onClick={()=>void act(()=>call("POST","/database/packages/"+p.id+"/external"),"Paketübertragung beauftragt; Status siehe Paket.",true)}>Extern übertragen</button></>}</div>)}
        </section>
        {dbScheduleDraft&&<section className="border rounded grid gap-3 p-3">
          <div className="font-medium">Datenbank-Zeitpläne (Core, Config, System ohne Geo)</div>
          {Object.entries(dbScheduleDraft).map(([k,value])=><fieldset key={k} className="border rounded p-2 grid gap-2">
            <legend className="font-semibold">{k.split(":")[0].toUpperCase()} · {k.endsWith(":internal")?"intern":"extern"}</legend>
            <label><input type="checkbox" checked={value.enabled} disabled={disabled} onChange={e=>editSchedule(k,"enabled",e.target.checked)}/> Aktiv</label>
            <div className="flex flex-wrap items-center gap-2">
              <label>Normal (Min.) <input type="number" min="1" max="43200" className="border rounded w-24" value={value.normalMinutes} onChange={e=>editSchedule(k,"normalMinutes",Number(e.target.value))}/></label>
              <label>Stab (Min.) <input type="number" min="1" max="43200" className="border rounded w-20" value={value.activeMinutes} onChange={e=>editSchedule(k,"activeMinutes",Number(e.target.value))}/></label>
              <label>Startzeit <input type="time" className="border rounded" value={value.at} onChange={e=>editSchedule(k,"at",e.target.value)}/></label>
              <label>Aufbewahren <input type="number" min="1" max="365" className="border rounded w-16" value={value.keep} onChange={e=>editSchedule(k,"keep",Number(e.target.value))}/></label>
              <label><input type="checkbox" checked={value.onStart??false} onChange={e=>editSchedule(k,"onStart",e.target.checked)}/> bei Stabsbeginn</label>
              <label><input type="checkbox" checked={value.onEnd??false} onChange={e=>editSchedule(k,"onEnd",e.target.checked)}/> bei Stabsende</label>
            </div>
            <div className="text-gray-600">Letzter Erfolg: {fmtDate(dbSchedule?.state?.[k]?.lastSuccess?.at)} · Datenstand: {fmtDate(dbSchedule?.state?.[k]?.lastSuccess?.dataAt)} · Nächster Lauf: {fmtDate(dbSchedule?.next?.[k])} · {dbSchedule?.state?.[k]?.reason||dbSchedule?.state?.[k]?.status||"Noch kein Lauf"}</div>
          </fieldset>)}
          <button type="button" className="border rounded px-3 py-1" disabled={disabled} onClick={()=>void act(async()=>{const r=await call("PUT","/database/schedules",dbScheduleDraft);setDbSchedule(r);setDbScheduleDraft(r.config);return r;},"Datenbank-Zeitpläne gespeichert.")}>Zeitpläne speichern</button>
          <div className="text-gray-600">Externe Datenbank-Sicherungen benötigen einen hinterlegten geprüften SSH-Hostschlüssel und einen geschützten Verschlüsselungsempfänger. Geo und Web-Orte bleiben manuell. Systempaket-Termine werden ohne freigegebenes gemeinsames Wartungsfenster verschoben.</div>
        </section>}

        {state?.manualJob&&<div>Dateisicherungsauftrag: {state.manualJob.status}</div>}
        {/* Einstellungen */}
        <section className="grid gap-2">
          <div className="font-medium">Automatische interne Sicherung</div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={cfg.enabled} onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })} />
            Aktiv {state?.autoDisabledByEnv && <span className="text-amber-700">(per Umgebungsvariable BACKUP_AUTO=off abgeschaltet)</span>}
          </label>
          <div className="flex flex-wrap gap-3 items-center">
            <label>Intervall Normalbetrieb (Minuten)
              <input type="number" min="5" max="10080" className="border rounded px-2 py-1 ml-2 w-24"
                value={cfg.intervalMinutes} onChange={(e) => setCfg({ ...cfg, intervalMinutes: e.target.value })} />
            </label>
            <label>Intervall aktiver Stab (Minuten)
              <input type="number" min="1" max={Math.max(1, Number(cfg.intervalMinutes) - 1)} className="border rounded px-2 py-1 ml-2 w-24"
                value={cfg.activeStabIntervalMinutes} onChange={(e) => setCfg({ ...cfg, activeStabIntervalMinutes: e.target.value })} />
            </label>
            <label>Aufbewahren (Anzahl)
              <input type="number" min="1" max="30" className="border rounded px-2 py-1 ml-2 w-20"
                value={cfg.keep} onChange={(e) => setCfg({ ...cfg, keep: e.target.value })} />
            </label>
          </div>
          <label>Startzeit Normalbetrieb <input type="time" value={cfg.startAt||""} onChange={e=>setCfg({...cfg,startAt:e.target.value})}/></label>
          <label><input type="checkbox" checked={cfg.onStart??true} onChange={e=>setCfg({...cfg,onStart:e.target.checked})}/> bei Stabsbeginn</label>
          <label><input type="checkbox" checked={cfg.onEnd??false} onChange={e=>setCfg({...cfg,onEnd:e.target.checked})}/> bei Stabsende</label>
          <div className="text-gray-600">
            <div className={state?.stabStatus?.active === false ? "text-gray-600" : "text-amber-700"}>
              {state?.stabStatus?.active === true ? "Stab hochgefahren" : state?.stabStatus?.active === false ? "Normalbetrieb" : "Stabsstatus unbekannt – vorsorglich kurzes Intervall"}
              {state?.effectiveIntervalMinutes != null && <> · Wirksames Intervall: {state.effectiveIntervalMinutes} Min.</>}
            </div>
            Nächste interne Sicherung: {state?.nextRunAt ? fmtDate(state.nextRunAt) : "–"}
            {state?.lastRun && (
              <> · Letzte: {fmtDate(state.lastRun.at)} {state.lastRun.ok ? "✓" : <span className="text-red-700">✗ {state.lastRun.error}</span>}</>
            )}
          </div>
        </section>

        {/* Extern */}
        <section className="grid gap-2">
          <div className="font-medium">Externe Sicherung (SFTP/SSH, Schlüssel-Login)</div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={cfg.external.enabled} onChange={(e) => setExt("enabled", e.target.checked)} />
            Automatische externe Sicherung aktiv
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label>Intervall extern (Minuten)<input type="number" min="5" max="10080" className="border rounded px-2 py-1 w-full" value={cfg.external.intervalMinutes} onChange={(e) => setExt("intervalMinutes", e.target.value)} /></label>
            <label>Intervall Stab extern (Min.)<input type="number" min="1" max="10080" className="border rounded px-2 py-1 w-full" value={cfg.external.activeStabIntervalMinutes} onChange={e=>setExt("activeStabIntervalMinutes",e.target.value)}/></label>
            <label>Startzeit Normalbetrieb extern<input type="time" value={cfg.external.startAt||""} onChange={e=>setExt("startAt",e.target.value)}/></label>
            <label><input type="checkbox" checked={cfg.external.onStart??false} onChange={e=>setExt("onStart",e.target.checked)}/> bei Stabsbeginn</label>
            <label><input type="checkbox" checked={cfg.external.onEnd??false} onChange={e=>setExt("onEnd",e.target.checked)}/> bei Stabsende</label>
            <label>Host<input className="border rounded px-2 py-1 w-full" value={cfg.external.host} onChange={(e) => setExt("host", e.target.value)} placeholder="nas.example.at" /></label>
            <label>Port<input type="number" className="border rounded px-2 py-1 w-full" value={cfg.external.port} onChange={(e) => setExt("port", e.target.value)} /></label>
            <label>Benutzer<input className="border rounded px-2 py-1 w-full" value={cfg.external.user} onChange={(e) => setExt("user", e.target.value)} /></label>
            <label>Externe Zwischenarchive lokal behalten<input type="number" min="1" max="100" className="border rounded px-2 py-1 w-full" value={cfg.external.keepLocal ?? 10} onChange={(e) => setExt("keepLocal", e.target.value)} /></label>
            <label>Anzahl extern behalten<input type="number" min="1" max="100" className="border rounded px-2 py-1 w-full" value={cfg.external.keepRemote} onChange={(e) => setExt("keepRemote", e.target.value)} /></label>
            <label className="col-span-2">Private Schlüsseldatei (Pfad auf dem StabServer)
              <input className="border rounded px-2 py-1 w-full" value={cfg.external.keyFile??state?.config?.external?.keyFile??""} onChange={(e) => setExt("keyFile", e.target.value)} placeholder="/home/bfkdo/.ssh/esas_backup" /></label>
            <label className="col-span-2">Zielverzeichnis auf dem externen System
              <input className="border rounded px-2 py-1 w-full" value={cfg.external.remoteDir} onChange={(e) => setExt("remoteDir", e.target.value)} placeholder="/srv/backup/esas" /></label>
          </div>
          <div className="space-y-2 rounded border p-3">
            <h3 className="font-medium">SSH-Schlüssel</h3>
            <p className="text-gray-600">Bei ALL-INKL den öffentlichen Schlüssel im KAS für den SSH-Benutzer hinterlegen.</p>
            <button type="button" className="rounded border px-2 py-1" disabled={externalDisabled||cfg.external.keyFile!==undefined}
              onClick={createSshKey}>Vorhandenen Schlüssel verwenden oder Ed25519-Schlüssel erzeugen</button>
            {cfg.external.keyFile!==undefined&&<p className="text-gray-600">Geänderten Schlüsselpfad zuerst speichern.</p>}
            {sshIdentity&&<>
              <label>Öffentlicher SSH-Schlüssel
                <textarea className="block w-full rounded border p-1 font-mono" readOnly value={sshIdentity.publicKey} rows={2}/>
              </label>
              <p className="break-all font-mono">{sshIdentity.fingerprint}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded border px-2 py-1" disabled={externalDisabled}
                  onClick={()=>act(()=>navigator.clipboard.writeText(sshIdentity.publicKey),"Öffentlicher Schlüssel kopiert.",true)}>Kopieren</button>
                <a className="rounded border px-2 py-1" href={API+"/external/ssh/key/download"}>Öffentlichen Schlüssel herunterladen</a>
              </div>
            </>}
            <button type="button" className="rounded border px-2 py-1" disabled={externalDisabled||!cfg.external.host}
              onClick={()=>act(async()=>setHostKey((await call("POST","/external/ssh/host",hostTarget())).hostKey),null,true)}>SSH-Hostschlüssel abrufen</button>
            {hostKey&&hostKey.host===cfg.external.host.trim().toLowerCase()&&hostKey.port===Number(cfg.external.port)&&<>
              <p className="break-all font-mono">{hostKey.host}:{hostKey.port} · {hostKey.type} · {hostKey.fingerprint}</p>
              <p className="break-all font-mono text-xs">{hostKey.publicKey}</p>
              <p>Vergleiche den Fingerabdruck mit einer vertrauenswürdigen Angabe des Anbieters.</p>
              <button type="button" className="rounded border px-2 py-1" disabled={externalDisabled}
                onClick={confirmHostKey}>Geprüften Hostschlüssel bestätigen</button>
            </>}
          </div>
          <div className="space-y-2 rounded border p-3">
            <h3 className="font-medium">GPG-Verschlüsselung externer Sicherungen</h3>
            <p>Öffentlichen Schlüssel importieren. Den privaten Entschlüsselungsschlüssel außerhalb des Stabservers aufbewahren.</p>
            {state?.config?.external?.gpgRecipient&&<p className="break-all font-mono">{state.config.external.gpgRecipient}</p>}
            <label className="block">Öffentlicher GPG-Schlüssel (.asc)
              <input ref={gpgInput} type="file" accept=".asc,.pgp,application/pgp-keys,text/plain" disabled={externalDisabled}
                className="block" onChange={event=>setGpgKeyFile(event.target.files?.[0]??null)}/>
            </label>
            <button className="rounded border px-2 py-1" type="button" disabled={externalDisabled||!gpgKeyFile}
              onClick={importGpgKey}>GPG-Empfänger importieren und speichern</button>
          </div>
          <div className="text-gray-600">
            <div>{state?.externalBusy ? "Externer Upload läuft" : state?.externalPaused ? <span className="text-amber-700">Externe Sicherung vorübergehend ausgesetzt – neuer Versuch automatisch</span> : state?.config?.external?.enabled ? "Externe Sicherung aktiv" : "Externe Sicherung deaktiviert"}</div>
            <div>Letzter erfolgreicher Upload: {fmtDate(state?.lastExternalSuccess?.at)}</div>
            {state?.lastExternal?.ok === false && <div className="text-amber-700">Letzter Fehler: {state.lastExternal.error}</div>}
            <div>Nächste externe Sicherung / Versuch: {fmtDate(state?.nextExternalAt)}</div>
          </div>
        </section>

        <div className="flex flex-wrap gap-2">
          <button type="button" className="border rounded px-3 py-1" disabled={externalDisabled}
            onClick={() => act(() => call("POST", "/external/test", { external: cfg.external }), "Verbindung zum externen System erfolgreich.", true)}>
            Verbindung testen
          </button>
          <button type="button" className="border rounded px-3 py-1" disabled={disabled}
            onClick={() => act(() => call("POST", "/run"), "Dateisicherungsauftrag gestartet. Status wird angezeigt.")}>
            Jetzt intern sichern
          </button>
          <button type="button" className="border rounded px-3 py-1" disabled={externalDisabled || !state?.config?.external?.enabled}
            onClick={() => act(() => call("POST", "/external/run"), "Externe Sicherung beauftragt; Status siehe letzte Übertragung.", true)}>
            Jetzt extern sichern
          </button>
        </div>

        <section className="grid gap-2">
          <div className="font-medium">Rücksicherung von diesem PC</div>
          <div className="text-gray-600">Eine heruntergeladene ESAS-Sicherung (.tar.gz) auswählen. Es wird keine automatische Sicherung des aktuellen Stands erstellt. Nach Rücksicherung des Benutzerbestands ist eine erneute Anmeldung erforderlich.</div>
          <input ref={uploadInput} type="file" accept=".tar.gz,.tgz,application/gzip"
            aria-label="Lokale ESAS-Sicherungsdatei" disabled={disabled}
            onChange={(e) => setUploadFile(e.target.files?.[0] || null)} />
          {uploadFile && <div>{uploadFile.name} · {fmtSize(uploadFile.size)}</div>}
          <button type="button" className="border rounded px-3 py-1 text-red-700"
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

        {/* Liste */}
        <section className="grid gap-2">
          <div className="font-medium">Vorhandene Sicherungen</div>
          {!state?.backups?.length && <div className="text-gray-600">Noch keine Sicherung vorhanden.</div>}
          {state?.backups?.map((b) => (
            <div key={b.name} className="flex flex-wrap items-center gap-2 border rounded px-2 py-1">
              <div className="grow">
                <div>{fmtDate(b.createdAt)} · {KIND[b.kind] || b.kind} · {fmtSize(b.size)}</div>
                <div className="text-xs text-gray-500">{b.name}</div>
              </div>
              <a className="border rounded px-2 py-1" href={`${API}/download/${encodeURIComponent(b.name)}`}>Download</a>
              {cfg.external.enabled && (
                <button type="button" className="border rounded px-2 py-1" disabled={externalDisabled}
                  onClick={() => act(() => call("POST", "/external/send", { name: b.name }), "Externe Übertragung beauftragt.", true)}>Extern senden</button>
              )}
              <button type="button" className="border rounded px-2 py-1 text-red-700" disabled={disabled}
                onClick={() => { if (window.confirm(`Lokale Dateisicherung vom ${fmtDate(b.createdAt)} unwiderruflich löschen?`))
                  act(() => call("DELETE", "/" + encodeURIComponent(b.name)), "Lokale Sicherung gelöscht."); }}>Intern löschen</button>
              {cfg.external.enabled && (
                <button type="button" className="border rounded px-2 py-1 text-red-700" disabled={externalDisabled}
                  onClick={() => { if (window.confirm(`Externe Kopie der Dateisicherung vom ${fmtDate(b.createdAt)} auf dem Sicherungsziel löschen?\n\nDie lokale Sicherung bleibt erhalten.`))
                    act(() => call("DELETE", "/" + encodeURIComponent(b.name) + "/external"), (r) => r.removed?.length ? "Externe Kopie gelöscht." : "Keine externe Kopie vorhanden.", true); }}>Extern löschen</button>
              )}
              <button type="button" className="border rounded px-2 py-1 text-red-700" disabled={disabled}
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
            </div>
          ))}
        </section>
      </div>
    </AdminSection>
  );
}
