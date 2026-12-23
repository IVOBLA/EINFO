// Exports exclude raw prompts/answers by default; admin review remains separate.
const fields=["caseId","repetition","task","modelName","modelDigest","serverId","profileId","catalogVersion","promptVersion","baseVersion","baseDigest","knowledgeDigest","ollamaVersion","quantization","durationMs","loadMs","totalMs","wallMs","generationMs","ttftMs","promptTokens","outputTokens","tokensPerSecond","warmModel","residentModelBytes","residentVramBytes","residentContextLength","applicationRejected","applicationVerified","rollbackVerified","completed","firstSchemaValid","finalSchemaValid","rolesValid","factsValid","contextValid","invalidApplied","manualReviewRequired","reviewerKind","score","qualityPassed","scanAttempts","scanField","cer","wer","charErrors","wordErrors","referenceCharacters","referenceWords","retrievalK","recallAtK","reciprocalRank","precisionAtK","retrievalExpectedCount","retrievalReturnedCount","retrievalMatchingCount","retrievalMissingCount","retrievalUnexpectedCount","retrievalDuplicateCount","retrievalExactSet","retrievalExactRequired","ocrExact","ocrFalseFill","ocrOmitted",
  ...["hostCpuPercent","hostRamBytes","hostGpuPercent","hostVramBytes"].flatMap(key=>[key+"Max",key+"Samples"]),"simulationPhase","retryOf","originalIndex"];
function project(row){
  const evaluation=row.evaluation||{};
  const ocr=evaluation.ocr||{};
  const retrieval=evaluation.retrieval||{};
  const ocrFields={cer:ocr.cer,wer:ocr.wer,charErrors:ocr.charErrors,wordErrors:ocr.wordErrors,
    referenceCharacters:ocr.referenceCharacters,referenceWords:ocr.referenceWords,
    retrievalK:retrieval.k,recallAtK:retrieval.recallAtK,reciprocalRank:retrieval.reciprocalRank,precisionAtK:retrieval.precisionAtK,
    retrievalExpectedCount:retrieval.expectedCount,retrievalReturnedCount:retrieval.returnedCount,
    retrievalMatchingCount:retrieval.matchingCount,retrievalMissingCount:retrieval.missingCount,
    retrievalUnexpectedCount:retrieval.unexpectedCount,retrievalDuplicateCount:retrieval.duplicateCount,
    retrievalExactSet:retrieval.exactSet,ocrExact:ocr.exact,ocrFalseFill:ocr.falseFill,ocrOmitted:ocr.omitted};
  return Object.fromEntries(fields.map(key=>[key,row[key]??evaluation[key]??ocrFields[key]??null]));
}
export function exportJson(rows,{catalogVersion,runId,status,nextIndex,total,run}={}){
  return JSON.stringify({formatVersion:2,catalogVersion,runId,status,nextIndex,total,...(run?{run}:{}),results:rows.map(project)},null,2)+"\n";
}
function cell(value){
  if(value===null||value===undefined)return '""';
  let text=String(value);
  // Prevent a model-controlled name or identifier becoming a spreadsheet formula.
  if(typeof value==="string"&&/^[\s]*[=+@\-]/u.test(text))text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}
export function exportCsv(rows){
  return fields.map(cell).join(";")+"\r\n"+rows.map(row=>{
    const values=project(row);return fields.map(key=>cell(values[key])).join(";");
  }).join("\r\n")+"\r\n";
}


// PDF is a readable, bounded aggregate report; JSON/CSV contain the full
// per-result identity and measurements. Do not select or recommend a model
// from this report alone. No raw case material is sent to PDFKit.
const reportNumber=value=>Number.isFinite(value)?value.toLocaleString("de-AT",{maximumFractionDigits:2}):"nicht gemessen";
const reportRate=value=>Number.isFinite(value)?reportNumber(value*100)+" %":"nicht bewertet";
const reportText=value=>{
  if(typeof value!=="string"||!value.trim())return "unbekannt";
  const clean=value.replace(/[\x00-\x1f\x7f]/g," ");
  return clean.length>160?clean.slice(0,157)+"...":clean;
};
const distribution=(label,m,unit="ms")=>`${label}: p50 ${reportNumber(m.p50)}, p95 ${reportNumber(m.p95)} (${unit}; n=${m.count})`;
const rateLine=(label,m)=>`${label}: ${reportRate(m.rate)} (n=${m.count})`;
const errorLine=(label,m)=>`${label}: ${reportRate(m.rate)} (Fehler: ${m.errors??"unbekannt"}, Referenz: ${m.reference??"unbekannt"}; n=${m.count})`;

export function benchmarkReportSections(groups,{runId,catalogVersion,status,nextIndex,total}={}){
  if(groups.length>250)throw Object.assign(Error("PDF-Bericht enthält mehr als 250 Vergleichsgruppen; bitte CSV oder JSON verwenden."),{status:413});
  const header={title:"ESAS KI-Modellbenchmark – Ergebnisbericht",lines:[
    "Lauf-ID: "+reportText(runId),"Katalog: "+reportText(catalogVersion),"Laufstatus: "+reportText(status),
    `Fortschritt: ${reportNumber(nextIndex)} / ${reportNumber(total)}`,
    `Gespeicherte Ergebnisse: ${groups.reduce((sum,g)=>sum+g.count,0)}; Vergleichsgruppen: ${groups.length}`,
    "Ausschließlich gespeicherte Messwerte; keine neuen Modellaufrufe und keine automatische Modellfreigabe.",
    "n = Anzahl verfügbarer Messungen bzw. bewerteter Ergebnisse. Nicht gemessene Werte bleiben unbekannt.",
    "Ollama-Residenzwerte sind Momentaufnahmen. Lokale Systemwerte umfassen alle Prozesse. Kurze Spitzen können zwischen den Stichproben liegen.",
    "GPU zeigt die höchste Auslastung einer Karte, VRAM den gleichzeitig belegten Speicher aller erfassten NVIDIA-Karten.",
    "TTFT misst die Zeit bis zum ersten sichtbaren Antwortteil im Datenstrom. Bei reinen Gesamtantworten bleibt der Wert offen.",
    "Schema-Erholung bedeutet zuerst ungültig und abschließend gültig, nicht Anzahl der Reparaturversuche.",
    "Vollständige Einzelwerte und Identitäten (auch bei gekürzten Bezeichnungen) in CSV/JSON. Keine Rohprompts, Rohantworten oder Scans."
  ]};
  const sections=groups.map((g,index)=>({title:`Vergleichsgruppe ${index+1} / ${groups.length}`,lines:[
    "Aufgabenart: "+reportText(g.task)+(g.simulationPhase==="experimental"?" (ScenarioPack)":""),"Modellname(n): "+reportText(g.modelNames.join(", ")),"Modell-Digest: "+reportText(g.modelDigest),"Server: "+reportText(g.serverId),
    "Profil: "+reportText(g.profileId),"Fallrevision: "+reportText(g.catalogVersion),"Promptrevision: "+reportText(g.promptVersion),
    "Ollama-Version: "+reportText(g.ollamaVersion),`Vergleichsidentität vollständig: ${g.comparisonIdentityComplete?"ja":"nein"}`,
    `Ergebnisse: ${g.count}; fehlgeschlagen: ${g.failures} (${reportRate(g.failureRate)}); fachliche Prüfung ausstehend: ${g.pendingReview}`,
    "Prüferart: "+(g.reviewerKinds?.join(", ")||"offen"),
    distribution("Laufzeit",g.latency),distribution("Laden",g.timings.loadMs),distribution("Gesamtzeit",g.timings.totalMs),
    distribution("Wandzeit",g.timings.wallMs),distribution("Generierung",g.timings.generationMs),distribution("TTFT",g.timings.ttftMs),
    distribution("Prompt-Token",g.throughput.promptTokens,"Token"),distribution("Antwort-Token",g.throughput.outputTokens,"Token"),
    distribution("Tokenrate",g.throughput.tokensPerSecond,"Token/s"),
    rateLine("Modell bereits geladen",g.warmModel),
    ...[["Modellresidenz (Byte)","residentModelBytes"],["VRAM-Residenz (Byte)","residentVramBytes"],["Kontextlänge","residentContextLength"]]
      .map(([label,key])=>`${label}: beobachtetes Maximum ${reportNumber(g.residencySnapshots[key].maxObserved)} (n=${g.residencySnapshots[key].count})`),
    ...[["CPU (%)","hostCpuPercent"],["RAM (Byte)","hostRamBytes"],["GPU (%)","hostGpuPercent"],["VRAM (Byte)","hostVramBytes"]]
      .map(([label,key])=>{
        const sample=g.hostSamples?.[key];
        return "System "+label+" – beobachtetes Maximum "+reportNumber(sample?.maxObserved)+" ("+(sample?.samples??0)+" Stichproben, n="+(sample?.count??0)+")";
      }),
    rateLine("Erstschema gültig",g.firstSchemaPass),rateLine("Endschema gültig",g.finalSchemaPass),rateLine("Schema-Erholung",g.schemaRecovered),
    ...(g.simulationProof?[`Vollständiger Simulationsnachweis (inkl. Rückrollung): ${g.simulationProof.passed} / ${g.simulationProof.count} Ergebnisse; keine Freigabe`]:[]),
    errorLine("OCR CER",g.ocr.cer),errorLine("OCR WER",g.ocr.wer),rateLine("OCR exakt",g.ocr.exact),rateLine("OCR Falschbefüllung",g.ocr.falseFill),rateLine("OCR Auslassung",g.ocr.omitted),
    ...(g.retrieval.length?g.retrieval.flatMap(r=>[
      `Retrieval K=${r.k}: Recall ${reportRate(r.recallAtK.mean)} (n=${r.recallAtK.count}); Präzision ${reportRate(r.precisionAtK.mean)} (n=${r.precisionAtK.count}); MRR ${reportNumber(r.reciprocalRank.mean)} (n=${r.reciprocalRank.count})`,
      rateLine("Exakte Treffermenge (gesamte Liste)",r.exactSet),
      ...[["Fehlende Treffer","missingCount"],["Zusätzliche Treffer","unexpectedCount"],["Doppelte Treffer","duplicateCount"]]
        .map(([label,key])=>`${label}: ${r[key].total??"unbekannt"} (n=${r[key].count})`)
    ]):
      ["Retrieval: nicht bewertet"])
  ]}));
  return [header,...sections];
}

export async function exportPdf(rows,meta){
  const [{default:PDFDocument},{summarizeResults}]=await Promise.all([import("pdfkit"),import("./evaluate.mjs")]);
  const sections=benchmarkReportSections(summarizeResults(rows),meta);
  const doc=new PDFDocument({size:"A4",margin:42,autoFirstPage:false,info:{Title:"ESAS KI-Modellbenchmark – Ergebnisbericht",Author:"ESAS"}});
  return new Promise((resolve,reject)=>{
    const chunks=[];
    doc.on("data",chunk=>chunks.push(chunk));
    doc.once("error",reject);
    doc.once("end",()=>resolve(Buffer.concat(chunks)));
    try{
      for(const section of sections){
        doc.addPage();
        doc.font("Helvetica-Bold").fontSize(17).fillColor("#172739").text(section.title);
        doc.moveDown(.6);
        for(const line of section.lines)doc.font("Helvetica").fontSize(10).fillColor("#202020").text(line,{lineGap:2});
      }
      doc.end();
    }catch(error){doc.destroy(error);}
  });
}
