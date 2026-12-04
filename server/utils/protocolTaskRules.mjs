// Shared fachliche Regeln for file and SQL command paths until the unified cutover.
const isLage = v => /^(lage|lagemeldung)$/i.test(String(v || ""));
const infoText = x => String(x?.information ?? x?.INFORMATION ?? x?.beschreibung ?? x?.text ?? x?.ERGAENZUNG ?? "").trim();
const taskType = x => /^(auftrag|lage|lagemeldung)$/i.test(String(x?.infoTyp ?? x?.TYP ?? x?.type ?? ""));

// ---- S2 safety-net helpers for incoming Lage entries -------------------------
const _norm = (s) => String(s ?? "").trim();
const _isFreeRow = (r) => _norm(r?.massnahme) === "" && _norm(r?.verantwortlich) === "";
const _isIncomingLageEntry = (e) =>
  isLage(e?.infoTyp) && isEingang(e?.uebermittlungsart) && _norm(e?.anvon).toUpperCase() !== "S2";
function ensureS2InNextFreeRow(entry) {
  if (!_isIncomingLageEntry(entry)) return;
  const m = Array.isArray(entry.massnahmen) ? entry.massnahmen : (entry.massnahmen = []);
  if (m.some((r) => _norm(r?.verantwortlich).toUpperCase() === "S2")) return;
  const idx = m.findIndex(_isFreeRow);
  if (idx >= 0) { m[idx] = { ...m[idx], verantwortlich: "S2" }; }
  else { m.push({ massnahme: "", verantwortlich: "S2", done: false }); }
}

const trimRoleLabel = (value) => String(value ?? "").trim();
const canonicalRoleId = (value) => {
  const raw = trimRoleLabel(value);
  if (!raw) return "";
  const match = raw.match(/\b(S[1-6]|EL|LTSTB)\b/i);
  if (match) return match[1].toUpperCase();
  return raw.replace(/\s+/g, "").toUpperCase();
};

function collectMeasureRoles(item) {
  const roles = new Map();
  const baseAnVon = titleFromAnVon(item);
  const desc = infoText(item);
  for (const measure of item?.massnahmen || []) {
    const label = trimRoleLabel(measure?.verantwortlich);
    if (!label) continue;
    const key = canonicalRoleId(label);
    if (!key) continue;
    const title = `${baseAnVon} ${String(measure?.massnahme ?? "").trim()}`.trim() || baseAnVon;
    if (!roles.has(key)) roles.set(key, { label, title });
  }
  return { roles, baseAnVon, desc };
}
const rolesOf = x => {
  const set = new Set();
  // 1) explizit angegebene Rollen
  if (Array.isArray(x?.verantwortliche)) {
    x.verantwortliche.forEach((r) => set.add(String(r).trim()));
  }
  // 2) Maßnahmen-Verantwortliche
  (x?.massnahmen || []).forEach((m) => {
    if (m?.verantwortlich) set.add(String(m.verantwortlich).trim());
  });
  return [...set].filter(Boolean);
};

const titleFromAnVon = (o) =>
  String(
    o?.anvon ?? o?.an_von ?? o?.anVon ??
    o?.name_stelle ?? o?.nameStelle ?? o?.name ?? ""
  ).trim() || "An/Von";

const isEingang = v => {
  const x = (v?.ein ?? v)?.toString().trim().toLowerCase();
  return x === "true" || x === "1" || x === "x" || x === "eingang";
};


export {isLage,infoText,taskType,ensureS2InNextFreeRow,trimRoleLabel,canonicalRoleId,collectMeasureRoles,rolesOf,titleFromAnVon,isEingang,_norm};
