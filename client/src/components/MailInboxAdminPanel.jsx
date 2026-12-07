import React,{useEffect,useState} from "react";
import MailRulesAdminPanel from "./MailRulesAdminPanel.jsx";
import {AdminSection,useAdminSave} from "./admin/AdminSave.jsx";

const API="/api/admin/mail/inbox";
const description="Ruft ein separates Eingangspostfach (IMAP/POP3 oder lokalen Ordner mail/inbox) ab. Relevante Mails werden als eingehende Meldung ins Protokoll übernommen und auf Wetterwarnungs-Datumsangaben durchsucht. Welche Mails relevant sind, bestimmen „Erlaubte Absender“ und die „Auswerteregeln“. Die Postfächer der Stabsstellen sind davon unabhängig.";
async function call(method,config){
  const r=await fetch(API,{method,credentials:"include",cache:"no-store",...(config?{headers:{"Content-Type":"application/json"},body:JSON.stringify(config)}:{})});
  const d=await r.json().catch(()=>({}));if(!r.ok||!d.ok)throw Error(d.error||"Automatischer Mailabruf nicht verfügbar");
  return d.config;
}
export default function MailInboxAdminPanel({locked=false,inboxId,rulesId}){
  const [cfg,setCfg]=useState(null),[err,setErr]=useState(""),[base,setBase]=useState(0);
  const draft=value=>({...value,allowedText:value.allowedFrom.join("\n")});
  useEffect(()=>{let alive=true;call("GET").then(c=>{if(alive){setCfg(draft(c));setBase(v=>v+1);}}).catch(e=>{if(alive)setErr(e.message);});return()=>{alive=false;};},[]);
  useAdminSave("mail-inbox",{label:"Automatischer Mailabruf",value:cfg??undefined,setValue:setCfg,baseKey:base,enabled:!!cfg,
    save:async()=>{setErr("");const {allowedText,...rest}=cfg;const value=await call("PUT",{...rest,allowedFrom:allowedText.split(/[\n;,]/).map(x=>x.trim()).filter(Boolean)});setCfg(draft(value));}});
  const set=(k,v)=>setCfg(c=>({...c,[k]:v}));
  const edit=(kind,k,v)=>setCfg(c=>({...c,[kind]:{...c[kind],[k]:v}}));
  return <>
  <AdminSection helpId="mail-inbox" id={inboxId} title="Automatische Mail-Auswertung" description={description}>
    {!cfg?<p>{err||"Lade …"}</p>:
    <div className="grid gap-3 mt-3 text-sm">
      <label><input data-help="mail-inbox.enabled" type="checkbox" checked={cfg.enabled} disabled={locked} onChange={e=>set("enabled",e.target.checked)}/> Automatischen Abruf aktivieren</label>
      <label>Abrufquelle <select data-help="mail-inbox.mode" className="border rounded p-1" value={cfg.mode} disabled={locked} onChange={e=>set("mode",e.target.value)}><option value="filesystem">Lokaler E-Mail-Eingang (mail/inbox)</option><option value="imap">IMAP</option><option value="pop3">POP3</option></select></label>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {[["pollSeconds","Abrufintervall (Sekunden)",5,86400],["limit","Mails pro Abruf",1,500],["quietLogMinutes","Ruhe-Log (Minuten)",0,1440]].map(([k,label,min,max])=><label key={k}>{label}<input data-help={`mail-inbox.${k}`} className="block border rounded p-1 w-full" type="number" min={min} max={max} value={cfg[k]} disabled={locked} onChange={e=>set(k,Number(e.target.value))}/></label>)}
      </div>
      <label>Erlaubte Absender (eine Adresse je Zeile)
        <textarea data-help="mail-inbox.allowed" className="block w-full border rounded p-1" rows={4} value={cfg.allowedText} disabled={locked} onChange={e=>set("allowedText",e.target.value)}/>
        <span className="text-xs text-gray-600">Nur Mails dieser Absender werden ausgewertet. Leer = alle Absender (nicht empfohlen).</span>
      </label>
      <label><input data-help="mail-inbox.deleteAfterRead" type="checkbox" checked={cfg.deleteAfterRead} disabled={locked} onChange={e=>set("deleteAfterRead",e.target.checked)}/> Nach dauerhafter Aufnahme aus der Quelle entfernen</label>
      {["imap","pop3"].map(kind=><fieldset key={kind} className="border rounded p-3 grid gap-2">
        <legend className="font-semibold">{kind.toUpperCase()}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {[["host","Server"],["port","Port"],["user","Benutzer"],...(kind==="imap"?[["mailbox","Ordner"]]:[])].map(([k,label])=><label key={k}>{label}<input data-help="mail-inbox.server" className="block border rounded p-1 w-full" type={k==="port"?"number":"text"} value={cfg[kind][k]} disabled={locked} onChange={e=>edit(kind,k,k==="port"?Number(e.target.value):e.target.value)}/></label>)}
          <label>Passwort <input data-help="mail-inbox.pass" className="block border rounded p-1 w-full" type="password" autoComplete="new-password" value={cfg[kind].pass||""} placeholder={cfg[kind].passwordSet?"Gespeichert (unverändert lassen)":"Nicht gesetzt"} disabled={locked||cfg[kind].clearPassword} onChange={e=>edit(kind,"pass",e.target.value)}/></label>
          <label><input data-help="mail-inbox.clearPassword" type="checkbox" checked={!!cfg[kind].clearPassword} disabled={locked} onChange={e=>edit(kind,"clearPassword",e.target.checked)}/> Gespeichertes Passwort löschen</label>
          <label><input data-help="mail-inbox.secure" type="checkbox" checked={cfg[kind].secure} disabled={locked} onChange={e=>edit(kind,"secure",e.target.checked)}/> TLS</label>
          <label><input data-help="mail-inbox.rejectUnauthorized" type="checkbox" checked={cfg[kind].rejectUnauthorized} disabled={locked} onChange={e=>edit(kind,"rejectUnauthorized",e.target.checked)}/> Zertifikat verifizieren</label>
        </div>
      </fieldset>)}
      {err&&<p role="alert" className="text-red-700">{err}</p>}
    </div>}
  </AdminSection>
  <MailRulesAdminPanel id={rulesId} locked={locked} unrestrictedSenders={!!cfg&&!cfg.allowedText.split(/[\n;,]/).some(line=>line.trim())}/>
  </>;
}
