// Richtet den (frischen) Testserver ein: Master-Key, Admin, Rollen mit Rechten, Benutzer je Stabsstelle.
// Alle Zugangsdaten kommen aus support/credentials.mjs (zentral).
import { request } from "@playwright/test";
import { MASTER_KEY, ROLE_DEFINITIONS, USERS, user } from "./credentials.mjs";

export default async function globalSetup(config) {
  const baseURL = config.projects[0].use.baseURL;
  const anon = await request.newContext({ baseURL });
  const admin = user("ADMIN");

  const st = await (await anon.get("/api/user/master/state")).json();
  if (!st.hasMaster) {
    const r = await anon.post("/api/user/master/setup", {
      data: { password: MASTER_KEY, adminUser: admin.username, adminPass: admin.password },
    });
    if (!r.ok()) throw new Error(`Master-Setup fehlgeschlagen: ${r.status()} ${await r.text()}`);
  }
  await anon.post("/api/user/master/unlock", { data: { password: MASTER_KEY } });

  const api = await request.newContext({ baseURL });
  const login = await api.post("/api/user/login", { data: { username: admin.username, password: admin.password } });
  if (!login.ok()) throw new Error(`Admin-Login fehlgeschlagen: ${login.status()} ${await login.text()}`);

  // Rollen inkl. App-Rechten
  const roles = Object.entries(ROLE_DEFINITIONS).map(([id, apps]) => ({ id, label: id, apps }));
  const rr = await api.put("/api/user/roles", { data: { roles } });
  if (!rr.ok()) throw new Error(`Rollen setzen fehlgeschlagen: ${rr.status()} ${await rr.text()}`);

  // Benutzer (idempotent)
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
