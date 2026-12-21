// Shared Core admission for exclusive operational maintenance. No optional-module imports.
import {createExclusiveMaintenance} from "../utils/exclusiveMaintenance.mjs";

const reject=(message,status=409)=>Object.assign(Error(message),{status});

// All checks run after the same application gate has drained current writers.
// State is provided by authoritative Core services, never by request data.
export function createOperationalMaintenance({gate,repository,authorize,readState,verifyRecovery}){
  if(typeof authorize!=="function"||typeof readState!=="function"||typeof verifyRecovery!=="function")
    throw TypeError("Wartungsprüfung nicht konfiguriert");
  async function requireAdmin(actor,purpose){
    if(await authorize({actor,purpose})!==true)throw reject("Administratorrechte erforderlich",403);
  }
  return createExclusiveMaintenance({
    gate,repository,
    async checkPreconditions({purpose,actor}){
      await requireAdmin(actor,purpose);
      const state=await readState();
      if(state?.staffActive!==false)throw reject("Stabsbetrieb hat Vorrang");
      if(state?.masterUnlocked!==true)throw reject("Master-Lock aktiv oder Status unbekannt",423);
      if(state?.simulationActive!==false)throw reject("Simulation läuft oder Status unbekannt");
      if(state?.scanActive!==false)throw reject("Scan-Auftrag läuft oder Status unbekannt");
      if(state?.otherOperationActive!==false)throw reject("Anderer Änderungsvorgang läuft oder Status unbekannt");
      if(state?.externalWritersActive!==false)throw reject("Externe Schreibprozesse laufen oder Status unbekannt");
    },
    async verifyRecovery({marker,actor}){
      await requireAdmin(actor,marker.purpose);
      // A caller must prove data integrity; neither an admin role nor an idle
      // process is sufficient to clear a persistent marker.
      if(await verifyRecovery({marker,actor})!==true)
        throw reject("Wiederherstellung nicht nachgewiesen");
    }
  });
}
