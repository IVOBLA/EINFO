import fs from "node:fs/promises";
// Only a missing file permits initial creation; never replace damaged data with an empty board.
export async function readBoardStrict(file) {
  let raw;
  try { raw = JSON.parse(await fs.readFile(file,"utf8")); }
  catch(e) { if(e?.code==="ENOENT") return null; throw e; }
  if (!raw || typeof raw.columns!=="object" || !raw.columns || Array.isArray(raw.columns) ||
      Object.values(raw.columns).some(col=>!col || !Array.isArray(col.items)))
    throw new Error("Einsatzboard beschädigt; Änderung abgebrochen");
  return raw;
}
