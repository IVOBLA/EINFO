// A confirmed empty OCR reference is intentional test data, not a missing value.
export function benchmarkCaseCanSave(draft,{disabled=false}={}){
  return !disabled&&typeof draft?.prompt==="string"&&!!draft.prompt.trim()&&typeof draft.criterion==="string"&&!!draft.criterion.trim()&&
    (draft.task!=="scan"||!!draft.image&&typeof draft.reference==="string"&&draft.confirmRealScan===true&&draft.confirmPrivacy===true&&draft.confirmReference===true);
}
