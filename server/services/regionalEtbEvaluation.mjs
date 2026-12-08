import {matchesPegelScope,pegelRuleScope} from "./regionalPegelScope.mjs";
import {createHash} from "node:crypto";

export const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const stamp = value => Date.parse(value);
const fresh = (value, now, maxAge) => Number.isFinite(stamp(value)) && stamp(value) <= now && now-stamp(value) <= maxAge*60000;
const text = value => String(value ?? "").trim().slice(0,1000);
const warningSignature = w => [w.level,w.start,w.end,w.area.map(a=>a.id),w.description];
const kinds = {new:"Neu",worse:"Verschärfung",better:"Entspannung",ended:"Aufhebung",changed:"Änderung",manual:"Manuelle Übernahme"};
const categories = {warnings:"Wetterwarnung",pegel:"Pegel",measured:"Wetter · Messung",nowcast:"Wetter · Nowcast",forecast:"Wetter · Prognose"};

export function regionalDescription(change) {
  const {before,after} = change;
  const item = after ?? before;
  const value = row => row ? row.source === "warnings" ? row.levelName || "Stufe "+row.level :
    [row.value,row.unit,row.trend?.direction].filter(v=>v!=null).join(" ") : "–";
  const areaOf = row => (row?.area || []).map(a=>a.name).join(", ");
  const periodOf = row => [row?.start||"–",row?.end||"–"].join(" bis ");
  const area = areaOf(item);
  const links = change.incidents?.map(i=>[i.label,i.title,i.section].filter(Boolean).join(" / ")).join(", ");
  return [
    `${categories[item.source]} · ${kinds[change.kind]} · ${item.name}`,
    `Quelle: ${item.provider} · Gebiet: ${area || item.regionName || item.water || "Einsatzgebiet"}`,
    `Bisher: ${value(before)} · Aktuell: ${value(after)}`,
    before&&after&&areaOf(before)!==areaOf(after) ? "Bisheriges Warngebiet: "+areaOf(before) : "",
    before&&after&&periodOf(before)!==periodOf(after) ? "Bisher gültig: "+periodOf(before) : "",
    item.start || item.end ? "Gültig: "+periodOf(item) : "",
    item.observedAt ? "Datenstand: "+item.observedAt : "",
    item.partial ? "Teilweise verfügbare Messwerte" : "",
    item.description || "",
    change.pegelRelation==="upstream"?"Räumlicher Bezug: laut Gewässernetz oberliegendes Teileinzugsgebiet":
      change.pegelRelation==="area"?(change.pegelArea?.source==="weather"?"Räumlicher Bezug: im Wettergebiet":"Räumlicher Bezug: im Einsatzgebiet"):"",
    change.rule ? "Regel: "+change.rule : "",
    links ? "Betroffene Einsatzstellen und Abschnitte: "+links : ""
  ].filter(Boolean).join("\n").slice(0,8500);
}

function collectWarnings(input,now) {
  const result = {};
  if (!input) return result;
  for (const group of input.groups) {
    for (const w of group.warnings) {
      // Invalid records are rejected by the source adapter before this stage.
      if (w.end && stamp(w.end) <= now) continue;
      const key = input.provider+":"+w.id;
      const item = result[key] ??= {source:"warnings",provider:input.provider,warningId:w.id,
        providerRevision:w.changeId??null,issued:w.issued??null,name:text(w.typeName),level:w.level,
        levelName:text(w.levelName),start:w.start,end:w.end,description:text(w.text),area:[]};
      item.area.push({id:group.id,name:text(group.name)});
    }
  }
  for (const item of Object.values(result)) item.area.sort((a,b)=>a.id.localeCompare(b.id));
  return result;
}

function classify(row,rule,previous) {
  const sign = rule.risk === "lower" ? -1 : 1;
  const limits = [...(rule.useConfigured ? row.thresholds.map(n=>n*sign) : []),
    ...(rule.threshold === null ? [] : [rule.threshold*sign])].filter(Number.isFinite).sort((a,b)=>a-b);
  const rating = limits.filter((limit,index) => row.value*sign >= limit - (index < (previous?.rating ?? 0) ? rule.hysteresis : 0)).length;
  const delta = previous ? (row.value-previous.item.value)*sign : 0;
  const ratio = previous?.item.value ? 100*Math.abs(delta)/Math.abs(previous.item.value) : null;
  const large = delta !== 0 && ((rule.absolute > 0 && Math.abs(delta) >= rule.absolute) ||
    (rule.relative > 0 && ratio !== null && ratio >= rule.relative));
  const trend = rule.trend && row.trend && (row.trend.direction === "steigend" || row.trend.direction === "fallend") ? row.trend.direction : null;
  let kind = null;
  const worseningTrend = rule.risk === "lower" ? "fallend" : "steigend";
  if (!previous) { if (rating || trend === worseningTrend) kind = "new"; }
  else if (rating !== previous.rating) kind = rating > previous.rating ? "worse" : "better";
  else if (large) kind = delta > 0 ? "worse" : "better";
  else if (trend && trend !== previous.trend && previous.item.observedAt !== row.observedAt)
    kind = trend === worseningTrend ? "worse" : "better";
  return {kind,rating,trend};
}

export function evaluateRegionalChange(input, policy, last, now = Date.now()) {
  const changes = [];
  const priorWarnings = last?.warnings ?? {};
  const warnings = collectWarnings(input.warnings,now);
  const warningFresh = input.warnings && fresh(input.warnings.updatedAt,now,policy.maxAgeMinutes);
  if (policy.warnings && warningFresh) {
    for (const [key,item] of Object.entries(warnings)) {
      const before = priorWarnings[key];
      if (!before || digest(warningSignature(before)) !== digest(warningSignature(item))) {
        const kind = !before ? "new" : before.level < item.level ? "worse" : before.level > item.level ? "better" : "changed";
        changes.push({key,kind,before,after:item,rule:"Offizielle Wetterwarnung",observation:item.start ?? input.warnings.updatedAt});
      }
    }
    for (const [key,before] of Object.entries(priorWarnings)) {
      if (!warnings[key]) changes.push({key,kind:"ended",before,rule:before.end && stamp(before.end)<=now ?
        "Offizielle Warnung abgelaufen" : "Offizielle Warnung aufgehoben oder Gebiet nicht mehr betroffen",observation:input.warnings.updatedAt});
    }
  }
  const metrics = {...last?.metrics};
  for (const row of input.metrics) {
    if (!fresh(row.observedAt,now,policy.maxAgeMinutes) || !Number.isFinite(row.value) || row.partial ||
        (row.end && stamp(row.end)<=now)) continue;
    for (const rule of policy.rules) {
      if (rule.source !== row.source || rule.metric !== row.metric ||
          !matchesPegelScope(rule,row,input.pegelScope)) continue;
      const scoped=row.source==="pegel"&&["area","upstream"].includes(pegelRuleScope(rule));
      // Keep the old comparison identity for explicitly selected stations and
      // the configured area; a changed spatial scope starts a new baseline.
      const {pegelScope:_scope,...legacyRule}=rule;
      const key = digest([scoped?rule:legacyRule,row.key,row.source,row.provider,row.metric,row.start,row.end,...(scoped?[input.pegelScope?.bbox]:[])]);
      const previous = metrics[key];
      // An identical sample may change freshness, never hazard classification.
      if (previous && (stamp(row.observedAt)<stamp(previous.latestAt) ||
          (previous.latestAt===row.observedAt && previous.latestValue===row.value))) continue;
      const {kind,rating,trend} = classify(row,rule,previous);
      if (kind) changes.push({key,kind,before:previous?.item,after:row,rule:rule.id,observation:row.observedAt,
        ...(scoped?{pegelScope:pegelRuleScope(rule),pegelRelation:input.pegelScope.stations[String(row.key)],
          pegelArea:{bbox:input.pegelScope.bbox,source:input.pegelScope.source}}:{})});
      const retain = !kind && previous && rating === previous.rating && trend === previous.trend;
      metrics[key] = {item:retain ? previous.item : row,rating,trend,seenAt:now,latestAt:row.observedAt,latestValue:row.value};
    }
  }
  const recent = Object.fromEntries(Object.entries(metrics).filter(([,v]) =>
    now-v.seenAt <= policy.maxAgeMinutes*60000 && (!v.item.end || stamp(v.item.end)>now)));
  return {changes,last:{warnings:warningFresh ? warnings : priorWarnings,metrics:recent}};
}

export function currentRegionalItems(input,policy,now=Date.now()) {
  const warnings = input.warnings && fresh(input.warnings.updatedAt,now,policy.maxAgeMinutes) ? collectWarnings(input.warnings,now) : {};
  return [...Object.values(warnings),...input.metrics.filter(row=>fresh(row.observedAt,now,policy.maxAgeMinutes) &&
    Number.isFinite(row.value) && (!row.end || stamp(row.end)>now))];
}
