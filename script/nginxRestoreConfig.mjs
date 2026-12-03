// Modify only the selected EINFO vhost and only the exact PostgreSQL restore
// location. Copy the existing location / directives so proxy headers and
// location-level access restrictions are not bypassed.
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const RESTORE_PATH = "/api/admin/backup/database/restore";
const DEFAULT_MAX = 20 * 1024 ** 3;
const override = max => ({
  client_max_body_size: max % (1024 ** 3) === 0 ? `${max / 1024 ** 3}g` : String(max),
  client_body_timeout: "300s",
  proxy_http_version: "1.1",
  proxy_request_buffering: "off",
  proxy_send_timeout: "300s",
  proxy_read_timeout: "14400s",
});

// Tokenize comments, quoted strings, escaped characters and nginx variables.
// Positions allow edits without reformatting unrelated vhosts/directives.
function parse(text) {
  const pattern = /#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\$\{[^}]+\}|(?:\\.|\$\{[^}]+\}|[^\s{};#"'\\])+|[{};]/g;
  const tokens = [];
  let end = 0;
  for (const match of text.matchAll(pattern)) {
    if (text.slice(end, match.index).trim()) throw Error("Nicht unterstützte nginx-Syntax");
    end = match.index + match[0].length;
    if (!match[0].startsWith("#")) tokens.push({ value: match[0], start: match.index, end });
  }
  if (text.slice(end).trim()) throw Error("Nicht unterstützte nginx-Syntax");
  let i = 0;
  function list(nested) {
    const nodes = [];
    while (i < tokens.length) {
      if (tokens[i].value === "}") {
        if (!nested) throw Error("Unerwartete nginx-Klammer");
        return { nodes, close: tokens[i++] };
      }
      const words = [];
      const start = tokens[i].start;
      while (i < tokens.length && !["{", "}", ";"].includes(tokens[i].value)) words.push(tokens[i++].value);
      const stop = tokens[i++];
      if (!words.length || !stop || stop.value === "}") throw Error("Unvollständige nginx-Direktive");
      if (stop.value === ";") nodes.push({ words, start, end: stop.end });
      else {
        const { nodes: children, close } = list(true);
        nodes.push({ words, start, end: close.end, open: stop.end, close: close.start, children });
      }
    }
    if (nested) throw Error("nginx-Block nicht geschlossen");
    return { nodes };
  }
  return list(false).nodes;
}

const direct = (node, name) => node.children?.filter(n => n.words[0] === name) || [];
const unquote = v => v?.replace(/^(['"])(.*)\1$/, "$2");
function proxyTarget(node) {
  const entries = direct(node, "proxy_pass");
  if (entries.length !== 1 || entries[0].words.length !== 2 ||
      !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(unquote(entries[0].words[1])))
    throw Error("Kein eindeutiger lokaler EINFO-Upstream in location /");
  return unquote(entries[0].words[1]);
}

export function configureRestoreLocation(text, domain, maxBytes = DEFAULT_MAX, {port, technicalLog=false, audioMB} = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error("Ungültiges NGINX_DB_RESTORE_MAX_BYTES");
  const top = parse(text);
  const servers = [...top, ...top.filter(n => n.words[0] === "http").flatMap(n => n.children || [])]
    .filter(n => n.words[0] === "server" && n.children &&
      (!domain || direct(n, "server_name").some(d => d.words.slice(1).map(unquote).includes(domain))));
  const candidates = servers.filter(n => direct(n, "location").some(l => {
    if (l.words.length !== 2 || l.words[1] !== "/") return false;
    if (!port) return !!domain;
    try { return proxyTarget(l) === "http://127.0.0.1:"+port; } catch { return false; }
  }));
  if (candidates.length !== 1) throw Error("EINFO-Serverblock mit location / nicht eindeutig; Restore-Location manuell prüfen");
  const server = candidates[0];
  // General upload size belongs to the selected server only. Do not touch
  // unrelated vhosts or explicit location-specific restrictions.
  if (audioMB !== undefined) {
    if (!Number.isSafeInteger(audioMB) || audioMB<1) throw Error("Ungültiges Audio-Uploadlimit");
    const limits=direct(server,"client_max_body_size");
    if(limits.length>1) throw Error("Mehrere Uploadlimits im EINFO-Serverblock");
    const entry=limits[0];
    const match=entry && /^(\d+)([kmg]?)$/i.exec(entry.words[1]);
    if(entry && !match) throw Error("Unbekanntes EINFO-Uploadlimit");
    const bytes=match && Number(match[1])*({k:1024,m:1024**2,g:1024**3}[match[2].toLowerCase()]||1);
    if(!entry || (bytes!==0 && bytes<audioMB*1024**2)) {
      const directive="client_max_body_size "+audioMB+"m;";
      const changed=entry?text.slice(0,entry.start)+directive+text.slice(entry.end):
        text.slice(0,server.open)+"\n    "+directive+text.slice(server.open);
      return configureRestoreLocation(changed,domain,maxBytes,{port,technicalLog});
    }
  }
  const locations = direct(server, "location");
  const root = locations.find(l => l.words.length === 2 && l.words[1] === "/");
  const upstream = proxyTarget(root);
  const exact = locations.filter(l => l.words.length === 3 && l.words[1] === "=" && unquote(l.words[2]) === RESTORE_PATH);
  if (exact.length > 1) throw Error("Mehrere Restore-Locations vorhanden");
  if (!exact.length) {
    // Unknown includes can define more specific locations or access policies.
    if (direct(server, "include").some(n =>
      n.words.length !== 2 || unquote(n.words[1]) !== "/etc/letsencrypt/options-ssl-nginx.conf"))
      throw Error("Zusätzliche Server-Includes vorhanden; Restore-Location manuell prüfen");
    // An exact location would bypass a more specific prefix or regex location.
    // Do not change such custom routing/access-policy configurations implicitly.
    for (const loc of locations.filter(l => l !== root)) {
      const [, modifier, arg] = loc.words;
      if (modifier === "~" || modifier === "~*") throw Error("Regex-Location vorhanden; Restore-Location manuell prüfen");
      const prefix = unquote(arg ?? modifier);
      if (modifier !== "=" && prefix && RESTORE_PATH.startsWith(prefix))
        throw Error("Spezifische API-Location vorhanden; Restore-Location manuell prüfen");
    }
  }
  const source = exact[0] || root;
  if (proxyTarget(source) !== upstream) throw Error("Restore-Location verwendet abweichenden Upstream");
  if (source.children.some(n => n.children || n.words[0] === "include"))
    throw Error("Verschachtelte oder eingebundene Location-Konfiguration; Restore-Location manuell prüfen");

  const settings = override(maxBytes);
  const logDirective = "access_log /var/log/einfo-nginx/restore.log einfo_technical";
  const hasLog = direct(source,"access_log").some(n=>n.words.join(" ")===logDirective);
  if (technicalLog && direct(source,"access_log").some(n=>n.words[1]==="off"))
    throw Error("Restore-Location mit access_log off; technische Protokollierung manuell prüfen");
  // On an existing location preserve everything else, including custom auth.
  // For a new location copy root settings, then replace only the six directives.
  if (exact.length && (!technicalLog || hasLog) && Object.entries(settings).every(([key, value]) => {
    const entries = direct(source, key);
    return entries.length === 1 && entries[0].words.join(" ") === key + " " + value;
  })) return text;

  let body = text.slice(source.open, source.close);
  for (const node of [...source.children].reverse()) {
    if (Object.hasOwn(settings, node.words[0]))
      body = body.slice(0, node.start - source.open) + body.slice(node.end - source.open);
  }
  // Insert at the end of the block, after inherited/copyable directives.
  body = body.trimEnd() + "\n" + Object.entries(settings).map(([k, v]) => `        ${k} ${v};`).join("\n") + "\n    ";
  if (technicalLog && !hasLog) body = body.trimEnd()+"\n        "+logDirective+";\n    ";
  if (exact.length) return text.slice(0, source.open) + body + text.slice(source.close);
  const block = `\n\n    # EINFO: großer PostgreSQL-Restore (andere Uploadlimits unverändert)\n    location = ${RESTORE_PATH} {${body}}`;
  return text.slice(0, root.end) + block + text.slice(root.end);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [file, domain, limit, port, logging, audioMB] = process.argv.slice(2);
    process.stdout.write(configureRestoreLocation(fs.readFileSync(file, "utf8"), domain, limit == null ? DEFAULT_MAX : Number(limit), {port, technicalLog:logging==="1", audioMB:audioMB===undefined?undefined:Number(audioMB)}));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
