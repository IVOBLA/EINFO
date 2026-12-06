import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import { createProtocolPdfBrowser } from "../utils/protocolPdfBrowser.mjs";

test("PDF rendering reuses one browser and limits concurrent and queued jobs", async () => {
  let launches = 0;
  let contexts = 0;
  const closed = [];
  const browser = new EventEmitter();
  browser.connected = true;
  browser.createBrowserContext = async () => {
    const id = ++contexts;
    return { newPage: async () => id, close: async () => closed.push(id) };
  };
  const render = createProtocolPdfBrowser(async () => {
    launches++;
    return browser;
  }, { concurrency: 2, maxWaiting: 1 });
  let unblock;
  const gate = new Promise(resolve => { unblock = resolve; });
  const first = render(async page => { await gate; return page; });
  const second = render(async () => { await gate; throw Error("Render failed"); });
  const secondFailed = assert.rejects(second, /Render failed/);
  const third = render(async page => page);
  try {
    await assert.rejects(render(async () => {}), { status: 503 });
    await setImmediate();
    assert.equal(contexts, 2);
  } finally {
    unblock();
  }
  assert.equal(await first, 1);
  await secondFailed;
  assert.equal(await third, 3);
  assert.equal(launches, 1);
  assert.deepEqual(closed.sort(), [1, 2, 3]);
});

test("a failed browser launch leaves the renderer available for another request", async () => {
  const browser = new EventEmitter();
  browser.connected = true;
  browser.createBrowserContext = async () => ({ newPage: async () => "page", close: async () => {} });
  let launches = 0;
  const render = createProtocolPdfBrowser(async () => {
    if (++launches === 1) throw Error("Launch failed");
    return browser;
  });
  await assert.rejects(render(async page => page), /Launch failed/);
  assert.equal(await render(async page => page), "page");
});
