import {createOperationalWorkerLink} from "../../server/utils/operationalFetcherLink.mjs";

// No local-file fallback: a stale or unfiltered snapshot must not reach the LLM.
export async function readRegionalContext({scopeOnly=false}={}) {
  try {
    const result=await createOperationalWorkerLink()("chatbot-regional-context"+(scopeOnly?"?scopeOnly=true":""));
    return typeof result?.key==="string" ? result : null;
  } catch { return null; }
}
