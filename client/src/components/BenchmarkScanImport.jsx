import React,{useState} from "react";

// Text fields of a Meldezettel that production reads with AI.
export const SCAN_FIELDS={datum:"Datum",zeit:"Uhrzeit",zu:"ZU",anvon:"Von",kanal:"Kanal",information:"Information/Auftrag",
  informationAddition:"Information/Auftrag – Ergänzung",rueckmeldung1:"Rückmeldung 1",ergehtAnText:"Externer Empfänger",
  ...Object.fromEntries([0,1,2,3,4].flatMap(i=>[["m"+i+".massnahme","Maßnahme "+(i+1)],["m"+i+".verantwortlich","Verantwortlich "+(i+1)]]))};
export const SCAN_TEMPLATE="\ufeffdatei;feld;solltext\r\nblatt01.pdf;datum;01.06.2026\r\nblatt01.pdf;information;\"Fiktives Beispiel; Keller überflutet\"\r\nblatt01.pdf;m0.massnahme;\r\n";
const maxBytes=200*1024*1024;
const confirmations=["real-scan","privacy","reference"];

export async function uploadScans(file,fetchImpl=fetch){
  const res=await fetchImpl("/api/admin/ki-benchmark/scan-import?confirmed=real-scan,privacy,reference",
    {method:"POST",credentials:"include",cache:"no-store",headers:{"Content-Type":"application/zip"},body:file});
  const data=await res.json().catch(()=>null);
  if(!res.ok||!data)throw Object.assign(Error(data?.error||`Import nicht möglich (HTTP ${res.status})`),{details:Array.isArray(data?.details)?data.details:[]});
  return data;
}
export default function BenchmarkScanImport({disabled,onImported}){
  const [file,setFile]=useState(null),[checked,setChecked]=useState({}),[busy,setBusy]=useState(false);
  const [message,setMessage]=useState(""),[error,setError]=useState(null),[inputKey,setInputKey]=useState(0);
  const ready=file&&confirmations.every(key=>checked[key]);
  function choose(next){
    setMessage("");setError(null);setChecked({});
    if(next&&(!/\.zip$/i.test(next.name)||next.size>maxBytes)){setFile(null);setInputKey(n=>n+1);setError({message:"ZIP-Datei bis 200 MB auswählen."});return;}
    setFile(next??null);
  }
  const confirm=key=>({checked:checked[key]===true,onChange:e=>{const value=e.target.checked;setChecked(prev=>({...prev,[key]:value}));}});
  async function submit(){
    if(!ready||busy||disabled)return;
    setBusy(true);setError(null);setMessage("");
    try{
      const r=await uploadScans(file);
      setMessage(`${r.sheets} Blätter ausgewertet. ${r.imported} Feldreferenzen neu, ${r.revised} korrigiert, ${r.unchanged} unverändert.`);
      setFile(null);setChecked({});setInputKey(n=>n+1);
      await onImported();
    }catch(e){setError(e);}
    finally{setBusy(false);}
  }
  return <fieldset disabled={disabled||busy} className="space-y-2 rounded border p-3" data-testid="ki-benchmark-scan-import">
    <legend className="px-1 font-medium">Meldezettel importieren</legend>
    <p>ZIP-Datei mit dem Ordner <code>scans/</code> (ganze Blätter als PNG, JPEG oder PDF) und der Datei <code>solltext.csv</code>. Es sind Vordrucke mit Passmarken nötig. ESAS schneidet die Felder wie beim Meldezettel-Scan aus und speichert nur die Ausschnitte mit Solltext.</p>
    <a data-help="ki-benchmark.scanTemplate" className="underline" download="solltext.csv" href={"data:text/csv;charset=utf-8,"+encodeURIComponent(SCAN_TEMPLATE)}>Vorlage solltext.csv</a>
    <label className="block">ZIP-Datei (maximal 200 MB)<input key={inputKey} data-help="ki-benchmark.scanArchive" type="file" accept=".zip,application/zip" className="w-full rounded border px-2 py-1" onChange={e=>choose(e.target.files?.[0])}/></label>
    <label className="flex gap-2"><input data-help="ki-benchmark.realScan" type="checkbox" {...confirm("real-scan")}/> Echtheit der Scans bestätigt</label>
    <label className="flex gap-2"><input data-help="ki-benchmark.privacy" type="checkbox" {...confirm("privacy")}/> Datenschutz geprüft</label>
    <label className="flex gap-2"><input data-help="ki-benchmark.confirmReference" type="checkbox" {...confirm("reference")}/> Solltexte mit den Originalen verglichen</label>
    <button type="button" data-help="ki-benchmark.scanImport" className="rounded border bg-white px-2 py-1 disabled:opacity-50" disabled={!ready} onClick={submit}>{busy?"Blätter werden ausgewertet …":"Meldezettel importieren"}</button>
    {message&&<p role="status">{message}</p>}
    {error&&<div role="alert" className="text-red-700"><p>{error.message}</p>{error.details?.length>0&&<ul className="max-h-60 list-disc overflow-auto pl-5">{error.details.map((line,i)=><li key={i}>{line}</li>)}</ul>}</div>}
  </fieldset>;
}
