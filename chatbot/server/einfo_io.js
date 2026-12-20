// SQL-backed read model for the chatbot and simulation.
import {createOperationalWorkerLink} from "../../server/utils/operationalFetcherLink.mjs";
export function flattenBoard(boardRaw) {
  if (!boardRaw || typeof boardRaw !== "object") return [];

  const cols = boardRaw.columns || {};
  const result = [];

  for (const [colKey, col] of Object.entries(cols)) {
    const items = Array.isArray(col.items) ? col.items : [];
    for (const it of items) {
      result.push({
        // card + Spalteninfo
        id: it.id,
        column: colKey,
        columnName: col.name || colKey,
        content: it.content || "",
        ort: it.ort || "",
        typ: it.typ || "",
        alerted: it.alerted || "",
        timestamp: it.timestamp || it.createdAt || null,
        statusSince: it.statusSince || null,
        externalId: it.externalId || null,
        humanId: it.humanId || null,
        // Rohobjekt für evtl. spätere Erweiterungen
        raw: it
      });
    }
  }

  return result;
}

// Kept as a capability query for callers; no runtime alternative.
export const usesOperationalCore=()=>true;
export async function readCoreInputs(){
  const snapshot=await createOperationalWorkerLink()("chatbot-snapshot");
  if(!snapshot?.scope?.id||!Array.isArray(snapshot.protocol)||!snapshot.taskBoards||!snapshot.board?.columns)
    throw Error("Ungültiger Core-Simulationssnapshot");
  return snapshot;
}
export function simulationWriteContext(inputs,stepId){
  if(!inputs.operationalScope)return undefined;
  return {scope:inputs.operationalScope,stepId,capturedAt:inputs.capturedAt,
    incidents:Object.fromEntries(inputs.board.map(card=>[card.id,card.raw.revision])),
    protocol:Object.fromEntries(inputs.protokoll.map(row=>[row.id,row.revision]))};
}
export async function readEinfoInputs(){
  const snapshot=await readCoreInputs();
  return {roles:snapshot.roles,board:flattenBoard(snapshot.board),
    aufgaben:Object.values(snapshot.taskBoards).flatMap(b=>b.items),protokoll:snapshot.protocol,
    operationalScope:snapshot.scope,capturedAt:new Date().toISOString()};
}
