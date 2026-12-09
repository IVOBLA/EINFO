import test from "node:test";
import assert from "node:assert/strict";
import PDFDocument from "pdfkit";
import {encodePng, decodeImage} from "../services/scan/imageOps.mjs";
import {recognizeInWorker, pdfPagesInWorker, previewInWorker} from "../services/scan/scanWork.mjs";

async function pdf() {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({size:"A4", autoFirstPage:false});
    const chunks = [];
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.addPage().text("Testseite eins");
    doc.addPage().text("Testseite zwei");
    doc.end();
  });
}

test("PDF-Rendern im Worker liefert Originalreihenfolge und lässt den Eventloop weiterlaufen", async () => {
  const input = await pdf();
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 10);
  try {
    const pages = await pdfPagesInWorker(input);
    assert.equal(pages.length, 2);
    assert.ok(pages.every(Buffer.isBuffer));
    assert.ok(pages.every(page => decodeImage(page).w > 2400));
    assert.ok(ticks >= 2, "HTTP-Hauptthread blieb während PDF-Rendern aktiv");
  } finally { clearInterval(timer); }
});
test("Scan-Fehler behält Status/Code; der folgende Auftrag geht weiter", async () => {
  const buffer = encodePng({w:1000, h:1200, data:new Uint8Array(1000*1200).fill(255)});
  await assert.rejects(recognizeInWorker(buffer, {loadLayout: () => { throw Error("unexpected layout"); }}), {status:422,code:"NO_MARKS"});
  const preview = await previewInWorker(buffer);
  assert.ok(Buffer.isBuffer(preview));
  assert.equal(decodeImage(preview).w, 1000);
});
