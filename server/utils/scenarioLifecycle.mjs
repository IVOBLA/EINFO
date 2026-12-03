import path from "node:path";
import { withJsonFileLock } from "./atomicFile.mjs";
// Cross-process lock, before protocol/board locks. Shared with simulation config writers.
export const withScenarioLifecycleLock=(dataDir,fn)=>withJsonFileLock(path.join(dataDir,"scenario_config.json"),fn,{timeoutMs:30000});
