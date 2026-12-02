// Reiner Importplan: keine DB-Schreibzugriffe, identische Regeln für Dry-Run und Import.
const textKey = value => String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const nameKey = c => textKey(c.display_name) + "\u0000" + textKey(c.organization);
export function channelKey(c) {
  const type = textKey(c.type);
  let value = String(c.value ?? "").trim();
  if (!value) return "";
  if (type === "phone" && /^\+?[\d\s()./-]+$/.test(value)) {
    value = value.replace(/^(?:\+43|0043)\s*\(0\)/, "+43").replace(/[\s()./-]/g, "");
    if (value.startsWith("00")) value = "+" + value.slice(2);
    else if (/^0[1-9]\d{5,}$/.test(value)) value = "+43" + value.slice(1);
  } else value = textKey(value);
  return type + ":" + value;
}
const keys = c => new Set((c.channels || []).map(channelKey).filter(Boolean));
const purpose = c => c.availability || "unknown";
export function mergeContact(old, incoming) {
  const channels = (old.channels || []).map(c => ({ ...c }));
  for (const c of incoming.channels || []) {
    const key = channelKey(c);
    const same = channels.find(x => channelKey(x) === key && (purpose(x) === purpose(c) || purpose(x) === "unknown" || purpose(c) === "unknown"));
    if (!same) {
      channels.push({ ...c, priority: Math.max(0, ...channels.map(x => Number(x.priority) || 0)) + 1,
        is_primary: !!c.is_primary && !channels.some(x => x.is_primary) });
    } else {
      if (!same.label && c.label) same.label = c.label;
      if (purpose(same) === "unknown" && purpose(c) !== "unknown" && !same.verified_at) same.availability = c.availability;
      if (!same.verified_at && c.verified_at && c.verification_source && purpose(same) === purpose(c)) {
        same.verified_at = c.verified_at;
        same.verification_source = c.verification_source;
      }
    }
  }
  // Sichtbarkeit und Aktiv-Status bleiben unverändert; Freitext nur ergänzen, nicht überschreiben.
  return { ...old, role_function: old.role_function || incoming.role_function,
    notes: old.notes || incoming.notes, channels, visible_roles: [...(old.visible_roles || [])] };
}
export function planContactImport(records, existing, { mode = "upsert" } = {}) {
  const working = new Map();
  const names = new Map(), channels = new Map();
  function add(map, key, id) { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(id); }
  function remember(id, c) {
    working.set(id, c); add(names, nameKey(c), id);
    for (const key of keys(c)) add(channels, key, id);
  }
  for (const c of existing) remember(String(c.id), c);
  const result = { created: 0, updated: 0, skipped: 0, errors: [], conflicts: [], operations: [] };
  records.forEach((c, i) => {
    const index = i + 1;
    if (!String(c.display_name || "").trim()) { result.errors.push({ index, error: "display_name_required" }); return; }
    const named = names.get(nameKey(c)) || new Set();
    const byChannel = new Set();
    for (const key of keys(c)) for (const id of channels.get(key) || []) byChannel.add(id);
    const matches = [...named].filter(id => byChannel.has(id));
    const conflict = (reason, ids) => {
      result.conflicts.push({ index, display_name: c.display_name, reason, candidateIds: [...ids] });
      result.skipped++;
    };
    // Ein eindeutiger Namens-/Kanal-Treffer genügt nicht, wenn weitere Kontakte
    // dieselben eingehenden Kanäle besitzen. Keine ungewollte Zusammenführung.
    if (matches.length === 1 && [...byChannel].some(id => id !== matches[0])) {
      conflict("Kontaktkanäle verweisen auf mehrere Kontakte", new Set([...named, ...byChannel]));
    } else if (matches.length === 1) {
      const id = matches[0];
      if (mode === "skip") { result.skipped++; return; }
      const merged = mergeContact(working.get(id), c);
      remember(id, merged);
      result.operations.push({ action: "update", id, payload: merged });
      result.updated++;
    } else if (matches.length > 1 || named.size || byChannel.size) {
      conflict(matches.length > 1 ? "Mehrere passende Kontakte" :
        named.size ? "Name/Organisation ohne eindeutigen gemeinsamen Kanal" :
        "Kontaktkanal wird bereits anderweitig verwendet", new Set([...named, ...byChannel]));
    } else {
      const id = "new:" + index;
      const payload = { ...c, channels: mergeContact({ channels: [] }, c).channels };
      remember(id, payload);
      result.operations.push({ action: "create", id, payload });
      result.created++;
    }
  });
  return result;
}
