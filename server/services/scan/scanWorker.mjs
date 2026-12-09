// CPU-intensive scan work must not block the HTTP event loop. Layout ownership
// stays in the server: the worker requests only the layout needed by the scan.
import { parentPort, workerData } from "node:worker_threads";
import { recognizeScan } from "./recognize.mjs";
import { decodeImage, downscale, encodePng } from "./imageOps.mjs";
import { pdfToPngPages } from "./pdfPages.mjs";

const errorData = err => ({ message: err?.message || String(err), status: err?.status, code: err?.code });
const input = Buffer.from(workerData.buffer);
async function loadLayout(payload) {
  return new Promise((resolve, reject) => {
    parentPort.once("message", ({ result, error }) => {
      if (error) reject(Object.assign(new Error(error.message), error));
      else resolve(result);
    });
    parentPort.postMessage({ layout: payload });
  });
}
try {
  let result;
  switch (workerData.operation) {
    case "recognize": result = await recognizeScan(input, { loadLayout }); break;
    case "pdf": result = await pdfToPngPages(input); break;
    case "preview": {
      const img = decodeImage(input);
      result = encodePng(downscale(img, Math.max(1, Math.round(img.w / 900))));
      break;
    }
    default: throw new Error("Unbekannter Scan-Auftrag");
  }
  parentPort.postMessage({ result });
} catch (err) {
  parentPort.postMessage({ error: errorData(err) });
}
