// An interrupted Git deployment can leave a disposable checkout in data/.
// Refuse to start runtime processes until the original directory has been
// restored; never initialize a new user store on top of an incomplete update.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function assertDeployRuntimeRestored(serverDir) {
  if (readdirSync(serverDir).some(name => name.startsWith(".deploy-runtime."))) {
    throw new Error("Unterbrochenes Deployment: Laufzeitdaten vor Dienststart wiederherstellen.");
  }
}

assertDeployRuntimeRestored(fileURLToPath(new URL("../", import.meta.url)));
