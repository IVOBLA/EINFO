// Explicit apps (including an empty map) take precedence over legacy capabilities.
// Only the historical Admin wildcard implies edit on the three established apps.
export const POLICY_APPS = ["einsatzboard", "aufgabenboard", "protokoll"];
const levels = new Set(["none", "view", "edit"]);
export function roleApps(role) {
  if (role?.apps && typeof role.apps === "object" && !Array.isArray(role.apps)) {
    return Object.fromEntries(Object.entries(role.apps).filter(([key, level]) =>
      /^[a-z0-9_-]+$/.test(key) && levels.has(level)));
  }
  const apps = Object.create(null);
  const capabilities = Array.isArray(role?.capabilities) ? role.capabilities : [];
  if (String(role?.id ?? role?.label).toUpperCase() === "ADMIN" && capabilities.includes("*")) {
    for (const app of POLICY_APPS) apps[app] = "edit";
  }
  for (const cap of capabilities) {
    const match = String(cap).trim().match(/^([a-z0-9_-]+)[:.](none|view|edit)$/i);
    if (!match) continue;
    const [, key, value] = match;
    const app = key.toLowerCase(), level = value.toLowerCase();
    if (apps[app] !== "edit" || level === "edit") apps[app] = level;
  }
  return { ...apps };
}
