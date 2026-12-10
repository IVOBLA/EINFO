import {createWeatherAlertRepository,validateAlertRevisions} from "./weatherAlertRepository.mjs";
import {getWeatherAlerts} from "./weatherService.js";
import {identifyWeatherAlerts} from "./weatherAlertIdentity.js";
export function createWeatherAlertService({repository=createWeatherAlertRepository(),readAlerts=getWeatherAlerts}={}) {
  async function current() {
    const data=await readAlerts();
    return {...data,warnings:identifyWeatherAlerts(data.warnings||[])};
  }
  async function list(userId) {
    const data=await current();
    const receipts=new Map((await repository.receipts(userId,data.warnings.map(w=>w.revision))).map(r=>[r.revision,r]));
    const warnings=data.warnings.map(w=>({...w,read:!!receipts.get(w.revision)?.read_at,sounded:!!receipts.get(w.revision)?.sounded_at}));
    return {...data,warnings,unreadCount:warnings.filter(w=>!w.read).length};
  }
  async function mark(userId,revisions,{read}) {
    const selected=new Set(validateAlertRevisions(revisions));
    const data=await current();
    if(!data.enabled || (!read&&!data.sound)) return [];
    // Only the exact revisions displayed by the client and still active
    // may be acknowledged; stale clicks must not mark a newer warning.
    return repository.record(userId,data.warnings.filter(w=>selected.has(w.revision)),{read});
  }
  return Object.freeze({list,mark});
}
