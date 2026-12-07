// A manually started target-host test may use the same SQL fixture only inside
// the dedicated Docker runner, with no network interface except loopback.
import fs from "node:fs";
import os from "node:os";

export function isLocalLoadContainer(env = process.env, interfaces = os.networkInterfaces(),
    marker = fs.existsSync("/.dockerenv")) {
  return env.E2E_LOCAL_LOAD === "1" && env.GITHUB_ACTIONS !== "true" && marker &&
    process.platform === "linux" && Object.keys(interfaces).length === 1 &&
    Object.entries(interfaces).every(([name, addresses]) =>
      name === "lo" && addresses.length > 0 && addresses.every(address => address.internal));
}

export function isIsolatedSqlEnvironment(env = process.env) {
  if (env.E2E_LOCAL_LOAD === "1") return isLocalLoadContainer(env);
  return env.GITHUB_ACTIONS === "true";
}
