import { Worker } from "node:worker_threads";

// One active CPU-heavy operation across scanner and uploads. The HTTP server
// remains responsive, including while a worker waits for an existing layout.
let tail = Promise.resolve();
let pending = 0;
export const MAX_SCAN_JOBS = 8;
export const scanBusyError = () => Object.assign(new Error("Scan-Auswertung ausgelastet – bitte erneut versuchen"), { status: 503, code: "SCAN_BUSY" });
const errorData = err => ({ message: err?.message || String(err), status: err?.status, code: err?.code });

function execute(operation, buffer, loadLayout) {
  const bytes = Uint8Array.from(buffer);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./scanWorker.mjs", import.meta.url), {
      workerData: { operation, buffer: bytes.buffer },
      transferList: [bytes.buffer],
    });
    let finished = false;
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      // Do not advance the queue until the prior worker releases its resources.
      void worker.terminate().then(
        () => error ? reject(error) : resolve(result),
        terminationError => reject(error || terminationError)
      );
    };
    worker.on("error", err => finish(err));
    worker.on("exit", code => {
      if (!finished) finish(new Error("Scan-Worker unerwartet beendet (" + code + ")"));
    });
    worker.on("message", async message => {
      if (finished) return;
      if (message.layout) {
        let reply;
        try { reply = { result: await loadLayout(message.layout) }; }
        catch (err) { reply = { error: errorData(err) }; }
        if (!finished) {
          try { worker.postMessage(reply); }
          catch (err) { finish(err); }
        }
      } else if (message.error) {
        finish(Object.assign(new Error(message.error.message), message.error));
      } else {
        finish(null, message.result);
      }
    });
  });
}

function queued(operation, buffer, loadLayout) {
  if (pending >= MAX_SCAN_JOBS) return Promise.reject(scanBusyError());
  pending++;
  const result = tail.then(() => execute(operation, buffer, loadLayout));
  tail = result.catch(() => {});
  return result.finally(() => { pending--; });
}

export async function recognizeInWorker(buffer, { loadLayout }) {
  const result = await queued("recognize", buffer, loadLayout);
  result.page = Buffer.from(result.page);
  for (const field of Object.values(result.fields)) {
    if (field.crop) field.crop = Buffer.from(field.crop);
  }
  return result;
}
export async function pdfPagesInWorker(buffer) {
  return (await queued("pdf", buffer)).map(page => Buffer.from(page));
}
export async function previewInWorker(buffer) {
  return Buffer.from(await queued("preview", buffer));
}
