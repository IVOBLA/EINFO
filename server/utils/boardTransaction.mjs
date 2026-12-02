import fs from "node:fs/promises";
import path from "node:path";
import { withJsonFileLock, writeFileAtomic } from "./atomicFile.mjs";
import { formatAuditRow } from "../auditLog.mjs";

export const BOARD_LOG_HEADERS = ["Zeitpunkt","Benutzer","EinsatzID","Einsatz","Aktion","Von","Nach","Einheit","Bemerkung","InternID"];
const header = BOARD_LOG_HEADERS.join(";");
const legacyHeader = BOARD_LOG_HEADERS.slice(0,-1).join(";");
const names = board => ({ log:path.join(path.dirname(board),"Lage_log.csv"), journal:path.join(path.dirname(board),"board-transaction.json") });
function validateBoard(board) {
  if(!board || !board.columns || typeof board.columns!=="object" || Array.isArray(board.columns) ||
    Object.values(board.columns).some(c=>!c||!Array.isArray(c.items))) throw new Error("BOARD_TRANSACTION_INVALID_BOARD");
}
async function readOptional(file) {
  try{return await fs.readFile(file,"utf8");}
  catch(e){if(e.code==="ENOENT")return null;throw e;}
}
async function syncDirectory(file) {
  // Windows does not support fsync of directory handles. Atomic rename still protects against process crashes.
  if(process.platform==="win32")return;
  const dir=await fs.open(path.dirname(file),"r");
  try{await dir.sync();}finally{await dir.close();}
}
async function modeFor(file) {
  try{return (await fs.stat(file)).mode & 0o777;}
  catch(e){if(e.code==="ENOENT")return 0o644;throw e;}
}
export async function boardFileVersion(file) {
  try{const st=await fs.stat(file,{bigint:true});return [st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join(":");}
  catch(e){if(e.code==="ENOENT")return null;throw e;}
}
export async function recoverBoardPair(boardFile) {
  const {log,journal}=names(boardFile);
  const raw=await readOptional(journal);
  if(raw===null)return false;
  const tx=JSON.parse(raw);
  if(tx?.format!==1 || typeof tx.csv!=="string")throw new Error("BOARD_TRANSACTION_INVALID_JOURNAL");
  validateBoard(tx.board);
  // Publish directory entry before modifying either materialized file.
  await syncDirectory(journal);
  await writeFileAtomic(boardFile,JSON.stringify(tx.board,null,2),"utf8",{mode:await modeFor(boardFile)});
  await writeFileAtomic(log,tx.csv,"utf8",{mode:await modeFor(log)});
  await syncDirectory(journal);
  await fs.unlink(journal);
  await syncDirectory(journal);
  return true;
}
export async function withBoardFiles(boardFile,fn) {
  await fs.mkdir(path.dirname(boardFile),{recursive:true});
  return withJsonFileLock(boardFile,async()=>fn(await recoverBoardPair(boardFile)));
}
export function appendBoardRows(previous,rows) {
  if(!Array.isArray(rows)||rows.some(row=>typeof row!=="string"||!row.endsWith("\n")))throw new Error("BOARD_TRANSACTION_INVALID_ROWS");
  if(previous===null||previous==="")return "\uFEFF"+header+"\n"+rows.join("");
  const end=previous.indexOf("\n");
  const first=(end<0?previous:previous.slice(0,end)).replace(/\r$/,"").replace(/^\uFEFF/,"");
  // Existing older logs omit InternID. Preserve every old row; append the extra column in the header.
  if(first===legacyHeader) previous=(previous.startsWith("\uFEFF")?"\uFEFF":"")+header+(end<0?"\n":previous.slice(first.length+(previous.startsWith("\uFEFF")?1:0)));
  else if(first!==header && !first.startsWith(header+";"))throw new Error("Unbekannter Einsatzlog-Header; Änderung abgebrochen");
  if(!previous.endsWith("\n"))previous+="\n";
  return previous+rows.join("");
}
// Must be called under withBoardFiles. Existing journal is replayed before a new transaction.
export async function commitBoardPair(boardFile,board,{rows=[],resetLog=false}={}) {
  validateBoard(board);
  const {log,journal}=names(boardFile);
  if(await readOptional(journal)!==null)throw new Error("BOARD_TRANSACTION_PENDING");
  if(!resetLog&&!rows.length) {
    await writeFileAtomic(boardFile,JSON.stringify(board,null,2),"utf8",{mode:await modeFor(boardFile)});
    await syncDirectory(boardFile);
    return;
  }
  const csv=resetLog?"\uFEFF"+header+"\n":appendBoardRows(await readOptional(log),rows);
  await writeFileAtomic(journal,JSON.stringify({format:1,board,csv}),"utf8",{mode:0o600});
  try { await recoverBoardPair(boardFile); }
  catch(e) { throw Object.assign(new Error("Board-Änderung im Journal gespeichert; Wiederherstellung ausstehend, nicht erneut ausführen",{cause:e}),{status:503,code:"BOARD_TRANSACTION_PENDING"}); }
}
export function boardAuditLine(card,action,from,to,role) {
  return formatAuditRow(BOARD_LOG_HEADERS,{Benutzer:role?"KI ("+role+")":"KI",EinsatzID:card.humanId||"",Einsatz:card.content||"",Aktion:action,Von:from,Nach:to,InternID:card.id||""},null);
}
