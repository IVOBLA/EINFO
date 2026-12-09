// PDF drucken: Firefox öffnet einen neuen Tab (versteckter Rahmen hängt dort in der Druckvorschau)
import { test } from "node:test";
import assert from "node:assert/strict";
import { isFirefox, printPdf } from "../src/utils/pdfPrint.js";

const FF = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36";

test("Browser-Erkennung", () => {
  assert.equal(isFirefox(FF), true);
  assert.equal(isFirefox(CHROME), false);
});

test("Firefox: neuer Tab statt verstecktem Rahmen, Popup-Sperre wird gemeldet", () => {
  const opened = [];
  assert.equal(printPdf("/api/x.pdf", { ua: FF, openWindow: (u) => { opened.push(u); return {}; } }), "tab");
  assert.deepEqual(opened, ["/api/x.pdf"]);
  assert.equal(printPdf("/api/x.pdf", { ua: FF, openWindow: () => null }), "blocked");
});

test("Chrome/Edge: unsichtbarer Rahmen mit echter Größe, Druck nach dem Laden", async () => {
  const printed = [];
  const appended = [];
  const frame = { style: {}, contentWindow: { focus() {}, print() { printed.push(1); } } };
  const doc = { createElement: () => frame, body: { appendChild: (f) => appended.push(f), contains: (f) => appended.includes(f) } };
  assert.equal(printPdf("/api/y.pdf", { ua: CHROME, doc, openWindow: () => { throw new Error("kein Tab"); } }), "iframe");
  assert.equal(frame.src, "/api/y.pdf#toolbar=0&navpanes=0&scrollbar=0");
  assert.notEqual(frame.style.width, "0");
  frame.onload();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(printed.length, 1);
});
