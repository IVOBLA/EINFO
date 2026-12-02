import {readVersionedJson,invalidateVersionedJson} from "./versionedJson.mjs";
import {normalizeTaskBoard} from "./taskBoardFormat.mjs";
import {writeFileAtomic} from "./atomicFile.mjs";
export const readTaskBoardRaw=file=>readVersionedJson(file);
export async function readTaskBoard(file){
  try{return normalizeTaskBoard(await readTaskBoardRaw(file));}
  catch(e){if(e.code==="ENOENT")return {items:[]};throw e;}
}
// Caller holds the common board-file lock. Legacy-array migration is explicit in the worker.
export async function writeTaskBoard(file,board){
  await writeFileAtomic(file,JSON.stringify(normalizeTaskBoard(board),null,2),"utf8");
  invalidateVersionedJson(file);
}
