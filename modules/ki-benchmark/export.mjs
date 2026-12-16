// Exports exclude raw prompts/answers by default; admin review remains separate.
const fields=["caseId","repetition","task","modelName","modelDigest","serverId","profileId","catalogVersion","promptVersion","ollamaVersion","durationMs","loadMs","totalMs","wallMs","promptTokens","outputTokens","tokensPerSecond","warmModel","residentModelBytes","residentVramBytes","residentContextLength","applicationVerified","rollbackVerified","completed","firstSchemaValid","finalSchemaValid","manualReviewRequired","qualityPassed","scanAttempts","scanField","cer","wer","ocrExact","ocrFalseFill","ocrOmitted"];
function project(row){
  const evaluation=row.evaluation||{};
  const ocr=evaluation.ocr||{};
  const ocrFields={cer:ocr.cer,wer:ocr.wer,ocrExact:ocr.exact,ocrFalseFill:ocr.falseFill,ocrOmitted:ocr.omitted};
  return Object.fromEntries(fields.map(key=>[key,row[key]??evaluation[key]??ocrFields[key]??null]));
}
export function exportJson(rows,{catalogVersion,runId}={}){
  return JSON.stringify({formatVersion:2,catalogVersion,runId,results:rows.map(project)},null,2)+"\n";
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

