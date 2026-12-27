import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {lookup} from "node:dns/promises";
import {isIP} from "node:net";

export const scopeHeader = "x-einfo-operational-scope";
const runDirectory = process.env.EINFO_TARGET_RUN;
export const label = runDirectory ? path.basename(runDirectory) : "";
export function saveTargetReport(name, data) {
  fs.writeFileSync(path.join(runDirectory, name + ".tmp"), JSON.stringify(data, null, 2));
  fs.renameSync(path.join(runDirectory, name + ".tmp"), path.join(runDirectory, name + ".json"));
}

function command(program, args) {
  return execFileSync(program, args, {encoding: "utf8", timeout: 15000, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"]}).trim();
}
export class TargetError extends Error {}
function requireTarget(condition, message) {
  if (!condition) throw new TargetError(message);
}

export function nginxDomain(config, port) {
  const hosts = new Set();
  for (const match of config.matchAll(/\bserver\s*\{/g)) {
    const start = match.index + match[0].length;
    let end = start, depth = 1;
    while (depth && end < config.length) {
      const char = config[end++];
      if (char === "{") depth++;
      if (char === "}") depth--;
    }
    const block = config.slice(start, end - 1);
    if (!/\blisten\s+(?:[^;\s]+:)?443(?:\s[^;]*)?;/.test(block) ||
        !new RegExp(`\\bproxy_pass\\s+http://(?:127\\.0\\.0\\.1|localhost):${port}(?:/[^;]*)?;`).test(block)) continue;
    for (const [, list] of block.matchAll(/\bserver_name\s+([^;]+);/g)) {
      for (const host of list.trim().split(/\s+/)) {
        if (/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(host)) hosts.add(host.toLowerCase());
      }
    }
  }
  requireTarget(hosts.size === 1, "Eindeutiger EINFO-HTTPS-vHost fehlt");
  return [...hosts][0];
}

export async function discoverTarget() {
  requireTarget(process.getuid() === 0 && /^EINFO-Lasttest-[\w-]+$/.test(label), "Start über sudo bash script/loadtest.sh erforderlich");
  const services = command("systemctl", ["list-units", "--type=service", "--state=running", "--no-legend", "--plain", "--full"])
    .split("\n").filter(line => /\bESAS\/EINFO Server\s*$/.test(line)).map(line => line.split(/\s+/)[0]);
  requireTarget(services.length === 1, "Eindeutiger laufender EINFO-Systemdienst fehlt");
  const unit = services[0];
  const pid = Number(command("systemctl", ["show", unit, "-p", "MainPID", "--value"]));
  requireTarget(Number.isSafeInteger(pid) && pid > 1, "EINFO-Hauptprozess fehlt");
  const cwd = fs.realpathSync(`/proc/${pid}/cwd`);
  const root = path.dirname(cwd);
  requireTarget(path.basename(cwd) === "server" && fs.existsSync(path.join(cwd, "server.js")), "EINFO-Installationsverzeichnis nicht erkannt");
  const runtime = Object.fromEntries(fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").filter(entry => entry.includes("="))
    .map(entry => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]));
  const port = Number(runtime.PORT || 4040);
  const pgPort = Number(runtime.EINFO_DB_PORT || 5432);
  requireTarget([port, pgPort].every(n => Number.isInteger(n) && n > 0 && n < 65536), "Ungültige Dienstports");
  requireTarget(["127.0.0.1", "::1", "localhost"].includes(runtime.EINFO_DB_HOST), "Lokales PostgreSQL der EINFO-Installation erforderlich");
  const domain = nginxDomain(command("nginx", ["-T"]).replace(/^\s*#.*$/gm, ""), port);
  const interfaces = JSON.parse(command("ip", ["-j", "address"]));
  const local = new Set(interfaces.flatMap(item => item.addr_info.map(address => address.local)));
  const addresses = await lookup(domain, {all: true});
  requireTarget(addresses.length && addresses.every(({address}) => isIP(address) && local.has(address)), "EINFO-Domain muss auf die lokale nginx-Adresse auflösen");
  const commit = command("git", ["-c", "safe.directory=" + root, "-C", root, "rev-parse", "HEAD"]);
  const version = command("git", ["-c", "safe.directory=" + root, "-C", root, "describe", "--tags", "--always"]);
  const availableBytes = directory => {
    const disk = fs.statfsSync(directory);
    return disk.bavail * disk.bsize;
  };
  requireTarget(availableBytes(runDirectory) >= 1024 ** 3 && availableBytes(root) >= 1024 ** 3, "Weniger als 1 GiB freier Speicher");
  const authorization = fs.statSync(process.env.E2E_CREDENTIALS_FILE);
  requireTarget(authorization.isFile() && authorization.uid === 0 && (authorization.mode & 0o077) === 0,
    "Zugangsdaten-Datei muss root gehören und unter 0600 geschützt sein");
  for (const tool of ["psql", "ps"]) command(tool, ["--version"]);
  const info = {commit, version, unit, root, port, pgPort, availableBytes: availableBytes(root)};
  requireTarget(command("systemctl", ["is-active", "nginx.service"]) === "active", "nginx-Systemdienst läuft nicht");
  saveTargetReport("system-info", info);
  return {...info, url: "https://" + domain, pid, installationId: runtime.EINFO_DB_INSTALLATION_ID};
}

// Der Alias darf keiner Spalte gleichen: json_agg(result) lieferte bei system_audit nur die Spalte „result“.
export const aggregateRows = query => `SELECT coalesce(json_agg(einfo_row),'[]') FROM (${query}) einfo_row`;

export function readDatabase(target, role) {
  requireTarget(["core", "config", "geo"].includes(role), "Ungültige Datenbankrolle");
  return {
    async query(sql, params = []) {
      const query = sql.replace(/\$(\d+)/g, (_, index) => {
        const value = params[Number(index) - 1];
        const text = Array.isArray(value) ? "{" + value.join(",") + "}" : value;
        if (typeof text !== "string" || !/^[\w{},-]+$/.test(text)) throw Error("Ungültiger SQL-Parameter");
        return "'" + text + "'";
      });
      const rows = JSON.parse(command("runuser", ["-u", "postgres", "--", "env", "-i", "PATH=/usr/bin:/bin",
        "PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=10000",
        "psql", "-XAtw", "-v", "ON_ERROR_STOP=1", "-h", "/var/run/postgresql", "-p", String(target.pgPort),
        "-d", "einfo_" + role, "-c", aggregateRows(query)]));
      return {rows};
    }
  };
}

export async function approvedScope(core, status, expectedContext) {
  const [{scenario_id, generation, active, exercise, workspace_status, permitted}] = (await core.query(`
    SELECT s.scenario_id,s.generation,s.active,e.exercise,e.status AS workspace_status,e.title LIKE 'EINFO-Lasttest:%' AS permitted
    FROM public.scenario_state s LEFT JOIN public.scenarios e ON e.id=s.scenario_id WHERE s.singleton`)).rows;
  requireTarget(scenario_id && permitted === true && (active ? exercise === true && workspace_status === "active" : workspace_status === "planned" && generation === null), "Kein freigegebener EINFO-Lasttest-Arbeitsbereich aktiv");
  requireTarget(status.scenarioId === scenario_id && status.generation === generation && status.active === active,
    "HTTPS-Arbeitsbereich und installierte Core-Datenbank widersprechen sich");
  requireTarget(!expectedContext || active === (expectedContext === "active"), "Übungsarbeitsbereich im falschen Stabszustand");
  return {id: scenario_id, generation};
}

export function pinnedScope(raw, scope) {
  const actual = JSON.parse(raw || "null");
  requireTarget(actual?.id === scope.id && actual?.generation === scope.generation, "Übungsarbeitsbereich wurde gewechselt");
}

export function hostSample(target) {
  const read = file => fs.readFileSync("/proc/" + file, "utf8").trim();
  const rss = {}, processCounts = {};
  const processes = command("ps", ["-eo", "pid=,rss=,comm="]).split("\n");
  for (const line of processes) {
    const [pid, kb, name] = line.trim().split(/\s+/);
    const group = Number(pid) === target.pid ? "einfo" : ["nginx", "postgres", "pg_dump", "gpg", "ssh"].includes(name) ? name : null;
    if (group) {
      rss[group] = (rss[group] || 0) + Number(kb);
      processCounts[group] = (processCounts[group] || 0) + 1;
    }
  }
  const stat = fs.statfsSync(target.root);
  return {cpuTicks: read("stat").split("\n")[0].trim().split(/\s+/).slice(1).map(Number),
    memory: Object.fromEntries(read("meminfo").split("\n").map(line => line.split(/:\s*/)).filter(([key]) =>
      ["MemTotal", "MemAvailable", "SwapTotal", "SwapFree"].includes(key)).map(([key, value]) => [key, parseInt(value, 10)])),
    disks: read("diskstats").split("\n").map(line => line.trim().split(/\s+/).slice(2)),
    interfaces: read("net/dev").split("\n").slice(2).map(line => line.trim().split(/[:\s]+/).filter(Boolean)),
    freeBytes: stat.bavail * stat.bsize, rssKiB: rss, processCounts};
}

export function serviceSqlErrors(target, from, until) {
  const pattern = "40001|40P01|could not serialize access|deadlock detected";
  const args = ["--unit", target.unit, "--since", "@" + Math.floor(from / 1000),
    "--until", "@" + Math.ceil(until / 1000), "--no-pager", "--output=cat", "--grep", pattern];
  let matches;
  try {
    matches = command("journalctl", args);
  } catch (error) {
    if (error.status !== 1 || error.stdout) return {available: false};
    matches = "";
  }
  const lines = matches ? matches.split("\n") : [];
  return {available: true, source: "einfo-journal", serializationLogMatches: lines.filter(line =>
    /\b40001\b|could not serialize access/i.test(line)).length,
    deadlockLogMatches: lines.filter(line => /\b40P01\b|deadlock detected/i.test(line)).length};
}
