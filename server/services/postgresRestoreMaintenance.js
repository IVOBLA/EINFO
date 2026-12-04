// Only the central registry owns in-process PostgreSQL connections.
import {databaseRegistry} from "../db/runtime.mjs";
import {clearHydroCache} from "./hydroCatchments.js";
import {resetWeatherDbCache} from "./weather/weatherService.js";
import {resetPegelDbCache} from "./pegel/pegelService.js";

export async function closePostgresPoolsAndCaches(timeoutMs=30000) {
  let timer;
  try {
    await Promise.race([
      databaseRegistry.pauseAndDrain(),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Pool drain timed out")),timeoutMs);}),
    ]);
  } finally { clearTimeout(timer); }
  clearHydroCache();
  resetWeatherDbCache();
  resetPegelDbCache();
}

export async function resumePostgresPools() {
  await databaseRegistry.resume();
}
