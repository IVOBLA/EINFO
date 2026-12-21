const stripTypePrefix = raw => String(raw||"").replace(/^T\d+\s*,?\s*/i,"").trim();
export function normalizeGroupNameForAlert(value) {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u2022\u2023\u25E6\u2043\u2219•◆●■◦▪◉]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned;
}

export function extractAlertedGroupsFromItem(item) {
  const groups = new Set();
  if (!item || typeof item !== "object") return groups;

  const push = (value) => {
    const name = normalizeGroupNameForAlert(value);
    if (name) groups.add(name);
  };

  const alertedGroupsArray = Array.isArray(item?.alertedGroups)
    ? item.alertedGroups
    : Array.isArray(item?.groups)
      ? item.groups
      : null;
  if (alertedGroupsArray) {
    for (const value of alertedGroupsArray) push(value);
  }

  const alertedRaw = item?.alerted;
  if (Array.isArray(alertedRaw)) {
    for (const value of alertedRaw) push(value);
  } else if (alertedRaw && typeof alertedRaw === "object") {
    for (const key of Object.keys(alertedRaw)) push(key);
  } else if (typeof alertedRaw === "string") {
    const replaced = alertedRaw
      .replace(/[\u2022\u2023\u25E6\u2043\u2219]/g, ",")
      .replace(/\s+\/\s+/g, ",")
      .replace(/\s+\|\s+/g, ",")
      .replace(/\s+·\s+/g, ",");
    for (const part of replaced.split(/[,;\n\r]+/)) {
      push(part);
    }
  }

  return groups;
}

export function mapIncomingItemToCardFields(item){
  const type       = String(item?.type??"").replace(/\n/g," ").trim();
  const content    = stripTypePrefix(type);
  const ort        = String(item?.additionalAddressInfo??"").trim();
  const alerted    = String(item?.alerted??"").trim();
  const latitude   = Number.isFinite(+item?.latitude)?+item.latitude:null;
  const longitude  = Number.isFinite(+item?.longitude)?+item.longitude:null;

  const externalIdRaw = (item?.externalId ?? item?.id ?? "").toString();
  const externalId    = externalIdRaw.trim();
  const location   = item?.location ?? "";
  const timestamp  = parseAT(item?.timestamp);
  const description= item?.description ?? "";
  const updated    = normalizeUpdatedField(item?.updated);
  return { content, ort, alerted, latitude, longitude, externalId, typ:type, location, timestamp, description, updated };
}

export function applyIncomingFieldsToCard(target, incoming) {
  if (!target || !incoming) return false;

  let changed = false;

  const assignIfChanged = (key, value) => {
    if (value === undefined) return;
    if (target[key] !== value) {
      target[key] = value;
      changed = true;
    }
  };

  const incomingUpdated = incoming.updated ?? null;
  const targetUpdated = target.updated ?? null;
  const hasIncomingUpdated = incomingUpdated !== null;
  const shouldOverwriteCoreFields =
    hasIncomingUpdated && incomingUpdated !== targetUpdated;

  if (shouldOverwriteCoreFields) {
    assignIfChanged("content", incoming.content);
    assignIfChanged("ort", incoming.ort);
    assignIfChanged("typ", incoming.typ);
    assignIfChanged("alerted", incoming.alerted);
    assignIfChanged("latitude", incoming.latitude);
    assignIfChanged("longitude", incoming.longitude);
    if (typeof incoming.description === "string") assignIfChanged("description", incoming.description);
  }

  if (typeof incoming.location === "string" && incoming.location) assignIfChanged("location", incoming.location);
  if (incoming.timestamp) assignIfChanged("timestamp", incoming.timestamp);
  if (incomingUpdated !== undefined) assignIfChanged("updated", incomingUpdated);

  return changed;
}

// Der Einsatz-Feed liefert österreichische Wandzeit ohne Zonenangabe
// ("21.12.2026 08:29:23"). Sie muss immer als Europe/Vienna gelesen werden –
// unabhängig davon, in welcher Zeitzone der Node-Prozess läuft (systemd/Ubuntu
// läuft oft in UTC, dann wäre die Alarmzeit sonst um 1 h bzw. 2 h verschoben).
const FEED_TIME_ZONE = "Europe/Vienna";
const viennaParts = new Intl.DateTimeFormat("en-US", {
  timeZone: FEED_TIME_ZONE, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});
function viennaOffsetMs(utcMs) {
  const p = Object.fromEntries(viennaParts.formatToParts(new Date(utcMs)).map(x => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}
export function viennaWallClockToISO(yyyy, mm, dd, HH, MM, SS = 0) {
  const wall = Date.UTC(+yyyy, +mm - 1, +dd, +HH, +MM, +SS);
  if (!Number.isFinite(wall)) return null;
  // Zweimal rechnen, damit auch Zeiten direkt an der Sommer-/Winterzeit-Umstellung stimmen.
  let utc = wall - viennaOffsetMs(wall);
  utc = wall - viennaOffsetMs(utc);
  const d = new Date(utc);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function parseAT(ts) {
  if (!ts) return null;
  const m = String(ts).trim().match(/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [_, dd, mm, yyyy, HH, MM, SS="00"] = m;
  return viennaWallClockToISO(yyyy, mm, dd, HH, MM, SS);
}

export function normalizeUpdatedField(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsedAt = parseAT(trimmed);
    if (parsedAt) return parsedAt;
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? trimmed : d.toISOString();
  }
  return null;
}

