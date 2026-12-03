// Fail closed if durable persistence is unavailable. A successfully returned
// write guarantees that both the file content and its directory entry were synced.
import fs from "node:fs/promises";
import path from "node:path";
import {randomBytes} from "node:crypto";

async function syncDirectory(dir) {
  const handle = await fs.open(dir, "r");
  try { await handle.sync(); }
  finally { await handle.close(); }
}

export async function writeRestoreJournal(file, record) {
  const dir = path.dirname(file);
  if (!record) {
    await fs.rm(file,{force:true});
    await syncDirectory(dir);
    return;
  }
  await fs.mkdir(dir,{recursive:true});
  const temp = file + "." + randomBytes(8).toString("hex") + ".tmp";
  try {
    const handle = await fs.open(temp,"wx",0o600);
    try { await handle.writeFile(JSON.stringify(record)); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temp,file);
    await syncDirectory(dir);
  } finally { await fs.rm(temp,{force:true}); }
}
