// Startet einen ISOLIERTEN ESAS-Testserver (eigener Datenordner, eigener Port).
//
// Warum so aufwendig? server/loadEnv.mjs lädt server/dot.env mit override:true. Damit würde
// dort stehendes DATA_DIR=./data jede von außen gesetzte Variable überschreiben und der Test
// würde die ECHTEN Betriebsdaten (server/data) benutzen. Wir bauen deshalb ein temporäres
// Server-Root aus Symlinks (ohne dot.env/.env/data) und starten server.js daraus.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(here, "..", "..");
const SERVER = path.join(REPO, "server");
const PORT = String(process.env.E2E_PORT || 4141);

// 1) Client in einen EIGENEN Ordner bauen (server/dist bleibt unangetastet – Vite leert outDir!)
const DIST = process.env.E2E_DIST_DIR ? path.resolve(process.env.E2E_DIST_DIR) : path.join(here, "..", ".build", "dist");
if (!fs.existsSync(path.join(DIST, "index.html")) || process.env.E2E_REBUILD === "1") {
  console.log(`[e2e] Baue Client nach ${DIST} …`);
  execFileSync("npx", ["vite", "build", "--outDir", DIST, "--emptyOutDir"], { cwd: path.join(REPO, "client"), stdio: "inherit" });
}

// 2) Temporäres Server-Root
const root = fs.mkdtempSync(path.join(os.tmpdir(), "esas-e2e-"));
const srv = path.join(root, "server");
fs.mkdirSync(srv);
fs.symlinkSync(path.join(REPO, "node_modules"), path.join(root, "node_modules"), "dir");
const SKIP = new Set(["dist", "data", "dot.env", "dot.env.local", ".env", ".ENV", "node_modules"]);
for (const name of fs.readdirSync(SERVER)) {
  if (SKIP.has(name)) continue;
  fs.symlinkSync(path.join(SERVER, name), path.join(srv, name));
}
fs.symlinkSync(DIST, path.join(srv, "dist"), "dir");
if (fs.existsSync(path.join(SERVER, "node_modules"))) fs.symlinkSync(path.join(SERVER, "node_modules"), path.join(srv, "node_modules"), "dir");

// 3) Frischer Datenordner: Konfiguration + Initialzustand, aber KEINE Benutzer/Master
const data = process.env.E2E_DATA_DIR ? path.resolve(process.env.E2E_DATA_DIR) : path.join(root, "data");
fs.mkdirSync(data, { recursive: true });
fs.cpSync(path.join(SERVER, "data", "conf"), path.join(data, "conf"), { recursive: true });
const initial = path.join(SERVER, "data", "initial");
for (const f of fs.readdirSync(initial)) {
  if (/^User_/i.test(f)) continue;
  fs.cpSync(path.join(initial, f), path.join(data, f), { recursive: true });
}
fs.mkdirSync(path.join(data, "user"), { recursive: true }); // Benutzer-/Master-Dateien (frisch, ohne Altbestand)
fs.writeFileSync(path.join(data, "protocol.json"), "[]");
console.log(`[e2e] Datenordner: ${data}`);

const env = {
  ...process.env,
  PORT,
  DATA_DIR: data,
  KANBAN_COOKIE_SECURE: "0",
  USER_SESSION_IDLE_TIMEOUT_MIN: "240",
  // Keine externen Abhängigkeiten im Test
  FF_ONCE: "1",
  CHATBOT_AUTOSTART: "0",
  PUPPETEER_SKIP_DOWNLOAD: "1",
};
const child = spawn(process.execPath, ["--preserve-symlinks", "--preserve-symlinks-main", path.join(srv, "server.js")], {
  cwd: srv, env, stdio: "inherit",
});
const stop = () => { try { child.kill("SIGTERM"); } catch {} setTimeout(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch {} process.exit(0); }, 500); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
child.on("exit", (c) => process.exit(c ?? 0));
