// Persist the installer-selected Geo region without changing connection identity.
import {createConfigModuleStore} from "../services/configModuleStore.mjs";
import {databaseRegistry} from "../db/runtime.mjs";
const [action,region]=process.argv.slice(2);
const store=createConfigModuleStore("postgisOptions");
try {
  if(action==="get") {
    const value=(await store.get()).region;
    process.stdout.write(typeof value==="string"&&/^AT-[1-9]$/.test(value)?value:"AT-2");
  } else if(action==="set"&&/^AT-[1-9]$/.test(region||"")) {
    await store.update(current=>current.region===region?current:{...current,region},"installer");
  } else throw new Error("Ungültige Geo-Region oder Aktion");
} finally { await databaseRegistry.pauseAndDrain(); }
