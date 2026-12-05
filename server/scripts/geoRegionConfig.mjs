// Persist the installer-selected Geo region without changing connection identity.
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {databaseRegistry} from "../db/runtime.mjs";
import {createWeatherConfigStore} from "../services/weather/weatherConfigStore.js";
import {configureRegion} from "./geoRegionDefaults.mjs";
const [action,region,name,bboxText]=process.argv.slice(2);
const store=createConfigModuleStore("postgisOptions");
try {
  if(action==="get") {
    const value=(await store.get()).region;
    process.stdout.write(typeof value==="string"&&/^AT-[1-9]$/.test(value)?value:"AT-2");
  } else if(action==="set"&&/^AT-[1-9]$/.test(region||"")) {
    await configureRegion({region,name,bbox:bboxText?.split(",").map(Number),regionStore:store,weatherStore:createWeatherConfigStore(),pegelStore:createConfigModuleStore("pegel")});
  } else throw new Error("Ungültige Geo-Region oder Aktion");
} finally { await databaseRegistry.pauseAndDrain(); }

