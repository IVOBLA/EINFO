import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readAufgBoardFile, writeAufgBoardFile, withAufgBoardFileLock } from "../server/aufgaben_board_io.js";

const tmpBoard = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "einfo-board-")), "Aufg_board_S4.json");

describe("aufgaben_board_io", () => {
  it("überschreibt eine nicht lesbare Datei NICHT mit einem leeren Board", async () => {
    const f = tmpBoard();
    const half = '{"items":[{"id":"A"},{"id":"B"';
    fs.writeFileSync(f, half);
    await expect(readAufgBoardFile(f, { roleId: "S4", writeBack: true, backupOnChange: false })).rejects.toThrow();
    expect(fs.readFileSync(f, "utf8")).toBe(half); // auf der Platte unverändert
  });

  it("legt eine fehlende Datei an und normalisiert das Array-Format", async () => {
    const f = tmpBoard();
    await readAufgBoardFile(f, { roleId: "S4", writeBack: true });
    expect(JSON.parse(fs.readFileSync(f, "utf8"))).toEqual({ items: [] });
    fs.writeFileSync(f, JSON.stringify([{ id: "X" }]));
    await readAufgBoardFile(f, { roleId: "S4", writeBack: true, backupOnChange: false });
    expect(JSON.parse(fs.readFileSync(f, "utf8"))).toEqual({ items: [{ id: "X" }] });
  });

  it("lehnt ungültige items auch bei schreibendem Aufrufer ab", async () => {
    const f = tmpBoard();
    const raw = '{"items":null}';
    fs.writeFileSync(f, raw);
    await expect(withAufgBoardFileLock(f, async () => {
      const board = await readAufgBoardFile(f, { locked: true });
      board.items.push({ id: "neu" });
      await writeAufgBoardFile(f, board);
    })).rejects.toThrow();
    expect(fs.readFileSync(f, "utf8")).toBe(raw);
  });

  it("writeAufgBoardFile schreibt atomar (keine Temp-Dateien zurück)", async () => {
    const f = tmpBoard();
    await writeAufgBoardFile(f, { items: [{ id: "A" }] });
    expect(JSON.parse(fs.readFileSync(f, "utf8")).items).toHaveLength(1);
    expect(fs.readdirSync(path.dirname(f)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
  });

  it("withAufgBoardFileLock serialisiert Read-Modify-Write (keine verlorenen Karten)", async () => {
    const f = tmpBoard();
    await writeAufgBoardFile(f, { items: [] });
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    await Promise.all(Array.from({ length: 10 }, (_, i) => withAufgBoardFileLock(f, async () => {
      const b = await readAufgBoardFile(f, { roleId: "S4", writeBack: false, locked: true });
      await sleep(5);
      b.items.push({ id: `k${i}` });
      await writeAufgBoardFile(f, b);
    })));
    expect(JSON.parse(fs.readFileSync(f, "utf8")).items).toHaveLength(10);
    expect(fs.existsSync(`${f}.lock`)).toBe(false);
  });
});
