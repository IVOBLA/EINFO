// Bereitet das Zielsystem vor. Alle Zugangsdaten kommen aus support/credentials.mjs (zentral).
//
//  Lokaler Testserver (frisch):   Master-Key, Admin, ALLE Rollen mit Rechten, Benutzer je Stabsstelle anlegen.
//  Entferntes/bestehendes System: Standard = NUR prüfen, ob sich alle Test-Benutzer anmelden können (E2E_PROVISION=0).
//                                 E2E_PROVISION=1 legt fehlende Rollen/Benutzer an, überschreibt aber nichts Bestehendes.
//
// Schutz: Die Tests SCHREIBEN Protokolle/Karten/Aufgaben. Gegen einen nicht-lokalen Host laufen sie nur mit
// E2E_ALLOW_REMOTE_WRITE=1 – damit nicht versehentlich in ein Echtsystem geschrieben wird.
import { request } from "@playwright/test";
import { MASTER_KEY, ROLE_DEFINITIONS, USERS, user } from "./credentials.mjs";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const ignoreHTTPSErrors = process.env.E2E_IGNORE_HTTPS === "1";

async function login(baseURL, u) {
  const ctx = await request.newContext({ baseURL, ignoreHTTPSErrors });
  const r = await ctx.post("/api/user/login", { data: { username: u.username, password: u.password } });
  const out = { ok: r.ok(), status: r.status(), ctx };
  if (!r.ok()) out.text = await r.text();
  return out;
}

async function prepare(config) {
  const baseURL = config.projects[0].use.baseURL;
  const host = new URL(baseURL).hostname;
  const isLocal = LOCAL_HOSTS.has(host);
  const provision = (process.env.E2E_PROVISION ?? (isLocal ? "1" : "0")) === "1";

  if (!isLocal && process.env.E2E_ALLOW_REMOTE_WRITE !== "1") {
    throw new Error(
      `Die Tests schreiben Testdaten nach ${baseURL} (kein lokaler Host).\n` +
        `Wenn das gewollt ist (Test-/Übungssystem, NICHT der echte Einsatzbetrieb), bewusst bestätigen:\n` +
        `  PowerShell: $env:E2E_ALLOW_REMOTE_WRITE="1"\n  Linux/macOS: export E2E_ALLOW_REMOTE_WRITE=1`,
    );
  }

  // Erreichbarkeit mit verständlicher Fehlermeldung (Firewall, falsche URL, Server aus)
  const anon = await request.newContext({ baseURL, ignoreHTTPSErrors });
  let st;
  try {
    const r = await anon.get("/api/user/master/state", { timeout: 15_000 });
    if (!r.ok()) throw new Error(`HTTP ${r.status()}`);
    st = await r.json();
  } catch (e) {
    throw new Error(`Zielsystem ${baseURL} nicht erreichbar (${e.message}). URL, Port 4000, Firewall/VPN prüfen.`);
  }

  if (!provision) {
    // Nur Anmeldung aller Test-Benutzer prüfen – es wird nichts am System verändert.
    const fehler = [];
    for (const u of Object.values(USERS)) {
      const l = await login(baseURL, u);
      if (!l.ok) fehler.push(`  ${u.key} (${u.username}): HTTP ${l.status}`);
      await l.ctx.dispose();
    }
    await anon.dispose();
    if (fehler.length) {
      throw new Error(
        `Anmeldung fehlgeschlagen für:\n${fehler.join("\n")}\n` +
          `→ Benutzer im Zielsystem anlegen, oder Zugangsdaten per E2E_USER_<KEY>/E2E_PASS_<KEY> bzw. E2E_CREDENTIALS_FILE angeben,\n` +
          `  oder mit E2E_PROVISION=1 fehlende Benutzer/Rollen automatisch anlegen (benötigt Master-Key + Admin).`,
      );
    }
    return;
  }

  // ---- Provisionierung ----
  const fresh = !st.hasMaster;
  const admin = user("ADMIN");
  if (fresh) {
    const r = await anon.post("/api/user/master/setup", {
      data: { password: MASTER_KEY, adminUser: admin.username, adminPass: admin.password },
    });
    if (!r.ok()) throw new Error(`Master-Setup fehlgeschlagen: ${r.status()} ${await r.text()}`);
  }
  const un = await anon.post("/api/user/master/unlock", { data: { password: MASTER_KEY } });
  if (!un.ok() && !fresh) console.warn(`[e2e] Master-Unlock nicht möglich (${un.status()}) – E2E_MASTER_KEY prüfen.`);

  const a = await login(baseURL, admin);
  if (!a.ok) throw new Error(`Admin-Login fehlgeschlagen: ${a.status} ${a.text}`);
  const api = a.ctx;

  // Rollen: frisches System → alle setzen; bestehendes System → nur FEHLENDE ergänzen (nichts überschreiben)
  const defined = Object.entries(ROLE_DEFINITIONS).map(([id, apps]) => ({ id, label: id, apps }));
  let roles = defined;
  if (!fresh) {
    const cur = await (await api.get("/api/user/roles")).json();
    const existing = Array.isArray(cur?.roles) ? cur.roles : [];
    const have = new Set(existing.map((r) => r.id));
    roles = [...existing, ...defined.filter((r) => !have.has(r.id))];
  }
  const rr = await api.put("/api/user/roles", { data: { roles } });
  if (!rr.ok()) throw new Error(`Rollen setzen fehlgeschlagen: ${rr.status()} ${await rr.text()}`);

  for (const u of Object.values(USERS)) {
    if (u.key === "ADMIN") continue;
    const r = await api.post("/api/user/users", {
      data: { username: u.username, password: u.password, displayName: u.displayName, role: u.role, roles: [u.role] },
    });
    if (!r.ok() && !/USERNAME_EXISTS/.test(await r.text())) {
      throw new Error(`Benutzer ${u.username} anlegen fehlgeschlagen: ${r.status()} ${await r.text()}`);
    }
  }
  await api.dispose();
  await anon.dispose();
}

export default async function globalSetup(config) {
  await prepare(config);
  if(process.env.E2E_PERF_FIXTURE==="1"){
    const {seedPerformanceFixture}=await import("./performance-fixture.mjs");
    await seedPerformanceFixture(config.projects[0].use.baseURL,Number(process.env.E2E_PERF_N||300));
  }
  // Gemeinsame Laufkennung + Startzeit für das Nachspielen (alle Worker erben diese Variablen)
  process.env.E2E_SIM_RUN ??= `TL${Date.now().toString(36)}`;
  process.env.E2E_SIM_START = String(Date.now() + 6000);
}
