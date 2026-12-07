import {PEGEL_SCOPES,pegelRuleScope} from "./regionalPegelScope.mjs";
import {createConfigModuleStore} from "./configModuleStore.mjs";

export const regionalParameters = Object.freeze({
  measured: ["precip1h","precip24h","temp","wind"],
  nowcast: ["precipMax","precip3h","gustMax"],
  forecast: ["precipMax","precip48h","gustMax"],
  pegel: ["level","flow"],
});
const nonnegative = value => Number.isFinite(value) && value >= 0;
const invalid = () => Object.assign(Error("Ungültige Wetter- und Pegelregeln"), {status:400});
export function validateRegionalEtbRules(raw) {
  if (!raw || typeof raw.warnings !== "boolean" || !nonnegative(raw.maxAgeMinutes) || raw.maxAgeMinutes <= 0 ||
      !Array.isArray(raw.rules) || raw.rules.length > 100 || !Array.isArray(raw.incidentTypes) || raw.incidentTypes.length > 100)
    throw invalid();
  const ids = new Set();
  const rules = raw.rules.map(rule => {
    if (!rule || !/^[\w-]{1,60}$/.test(rule.id) || ids.has(rule.id) ||
        !Object.hasOwn(regionalParameters,rule.source) || !regionalParameters[rule.source].includes(rule.metric) ||
        !["higher","lower"].includes(rule.risk) ||
        ![rule.absolute,rule.relative,rule.hysteresis].every(nonnegative) ||
        (rule.threshold !== null && !Number.isFinite(rule.threshold)) ||
        typeof rule.useConfigured !== "boolean" || typeof rule.trend !== "boolean" ||
        (rule.trend && rule.source !== "pegel") || typeof rule.station !== "string" ||
        rule.station.length > 200 || (rule.station && rule.source !== "pegel")) throw invalid();
    ids.add(rule.id);
    const {id,source,metric,risk,absolute,relative,hysteresis,threshold,useConfigured,trend,station} = rule;
    const pegelScope=source==="pegel"?pegelRuleScope(rule):null;
    if(source==="pegel"&&(!PEGEL_SCOPES.includes(pegelScope)||(pegelScope==="station")!==!!station.trim()) ||
      source!=="pegel"&&rule.pegelScope!=null)throw invalid();
    return {id,source,metric,risk,absolute,relative,hysteresis,threshold,useConfigured,trend,station,...(pegelScope?{pegelScope}:{})};
  });
  const incidentTypes = raw.incidentTypes.map(item => {
    if (!item || typeof item.type !== "string" || !item.type.trim() || item.type.length > 160 ||
        !Array.isArray(item.parameters) || item.parameters.some(key =>
          key !== "warnings" && !Object.entries(regionalParameters).some(([source,metrics]) => metrics.some(metric => key === source+"."+metric)))) throw invalid();
    return {type:item.type.trim(),parameters:[...new Set(item.parameters)]};
  });
  return {warnings:raw.warnings,maxAgeMinutes:raw.maxAgeMinutes,rules,incidentTypes};
}
const store = createConfigModuleStore("regionalEtb");
export const regionalEtbRules = {
  async get(){return validateRegionalEtbRules(await store.get());},
  async defaults(){return validateRegionalEtbRules(await store.getDefaults());},
  async save(raw,actorId){
    const value=validateRegionalEtbRules(raw);
    return store.update(()=>value,actorId);
  }
};
