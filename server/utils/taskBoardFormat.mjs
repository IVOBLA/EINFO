/** Ältere Initialboards dürfen ein Objekt ohne items sein. Beschädigte Daten nicht ersetzen. */
export function normalizeTaskBoard(board) {
  if (!board || typeof board !== "object" || Array.isArray(board)) throw new Error("Ungültiges Aufgabenboard");
  if (!Object.hasOwn(board, "items")) return { ...board, items: [] };
  if (!Array.isArray(board.items)) throw new Error("Ungültiges Aufgabenboard");
  return board;
}
