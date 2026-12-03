// Shared by the real maintenance gate and isolated integration tests.
import {destroyPool} from "./postgisClient.js";
import {destroyKeywordsPool} from "./postgisKeywordsStore.js";
import {closeContactsDb} from "./contactsDb.js";
import {closeHydroDb} from "./hydroCatchments.js";
import {closeWeatherAreas} from "./weather/weatherAreas.js";
import {closePegelAreas} from "./pegel/pegelAreas.js";
import {resetWeatherDbCache} from "./weather/weatherService.js";
import {resetPegelDbCache} from "./pegel/pegelService.js";

export async function closePostgresPoolsAndCaches(timeoutMs=30000) {
  let timer;
  try {
    await Promise.race([
      Promise.all([destroyPool(),destroyKeywordsPool(),closeContactsDb(),closeHydroDb(),closeWeatherAreas(),closePegelAreas()]),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Pool drain timed out")),timeoutMs);}),
    ]);
  } finally { clearTimeout(timer); }
  resetWeatherDbCache();
  resetPegelDbCache();
}
