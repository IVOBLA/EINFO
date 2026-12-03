// Use precisely the same dotenv loader and precedence as server.js.
// Run from server/ after installing workspace dependencies.
import "../server/utils/loadEnv.mjs";
const value=String(process.env.PORT || 4040);
if (!/^\d+$/.test(value) || Number(value)<1 || Number(value)>65535) {
  console.error("EINFO-PORT muss eine gültige TCP-Portnummer sein.");
  process.exitCode=1;
} else process.stdout.write(String(Number(value)));
