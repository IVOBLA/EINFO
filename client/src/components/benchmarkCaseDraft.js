// A confirmed empty OCR reference is intentional test data, not a missing value.
export function benchmarkCaseCanSave(draft,{disabled=false}={}){
  return !disabled&&typeof draft?.prompt==="string"&&!!draft.prompt.trim()&&typeof draft.criterion==="string"&&!!draft.criterion.trim()&&
    (draft.task!=="scan"||!!draft.image&&typeof draft.reference==="string"&&draft.confirmRealScan===true&&draft.confirmPrivacy===true&&draft.confirmReference===true);
}

export function benchmarkAdminState(header){
  const visible=header==="available"||header==="legacy";
  return {visible,configurable:header==="available"||header==="disabled",
    unavailable:header==="unavailable",legacy:header==="legacy"};
}

// Each UI selection varies one factor at a time. Explicitly suppress the
// planner's default temperature and context sweeps for other dimensions.
export const benchmarkSweeps=Object.freeze({
  baseline:["Nur Basisprofil",null],
  temperature:["Temperatur · 0 / 0,02 / 0,1 / 0,2",[0,0.02,0.1,0.2]],
  contexts:["Kontext · 4.096 / 8.192 / 12.288 / 16.384",[4096,8192,12288,16384]],
  gpuLayers:["GPU-Layer · Auto / 10 / 20 / 30",[null,10,20,30]],
  thinking:["Denkmodus · aus / ein",[false,true]],
  maxTokens:["Antwortlimit · 1.024 / 2.048 / 4.000",[1024,2048,4000]],
  topP:["Top P · 0,8 / 0,92 / 1",[0.8,0.92,1]],
  topK:["Top K · 20 / 40 / 50",[20,40,50]],
  repeatPenalty:["Wiederholungsstrafe · 1 / 1,1 / 1,15",[1,1.1,1.15]]
});
export function benchmarkSweep(key){
  if(!Object.hasOwn(benchmarkSweeps,key))throw Error("Unbekannter Parametervergleich");
  const values=benchmarkSweeps[key][1];
  return values?{profileChoices:{temperature:[],contexts:[],[key]:[...values]}}:{};
}
