import {expect} from "@playwright/test";
import {gzipSync} from "node:zlib";

export async function verifyBrowserBudgets(viewer, information, metrics) {
  const {api, page, context} = viewer;
  const response = await api.get("/api/protocol");
  try {
    expect(response.ok()).toBe(true);
    metrics.protocolGzipBytes = gzipSync(await response.body()).length;
    expect.soft(metrics.protocolGzipBytes).toBeLessThan(1_500_000);
  } finally {
    await response.dispose();
  }

  await page.addInitScript(() => {
    window.einfoLoadLongTasks = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) window.einfoLoadLongTasks.push(entry.duration);
    }).observe({entryTypes: ["longtask"]});
  });
  const rows = page.locator("table tbody tr").filter({hasNotText: "— keine Einträge —"});
  const timed = async (name, budget, action) => {
    const start = performance.now();
    await action();
    metrics[name] = Math.round(performance.now() - start);
    expect.soft(metrics[name], name).toBeLessThan(budget);
  };
  await timed("listLoadMs", 3500, async () => {
    await page.goto("/#/protokoll");
    await expect(rows.first()).toBeVisible();
  });
  await timed("sortMs", 600, async () => {
    const header = page.locator("th", {hasText: "NR."});
    await header.click();
    await expect(header).toHaveAttribute("aria-sort", /ascending|descending/);
  });
  await timed("searchMs", 700, async () => {
    await page.locator("#protocolSearch").fill(information);
    await expect(rows).toHaveCount(1);
  });
  metrics.longestTaskMs = await page.evaluate(() => Math.max(0, ...window.einfoLoadLongTasks));
  expect.soft(metrics.longestTaskMs).toBeLessThan(500);

  const cdp = await context.newCDPSession(page);
  let bytes = 0;
  try {
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", {cacheDisabled: true});
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 150, downloadThroughput: 1.5 * 1024 * 1024 / 8,
      uploadThroughput: 0.75 * 1024 * 1024 / 8
    });
    cdp.on("Network.loadingFinished", event => { bytes += event.encodedDataLength; });
    await timed("slowNetworkLoadMs", 15000, async () => {
      await page.reload();
      await expect(rows.first()).toBeVisible();
    });
    metrics.slowNetworkBytes = bytes;
    expect.soft(bytes).toBeLessThan(4 * 1024 * 1024);
  } finally {
    await cdp.detach();
  }
  metrics.views = {};
  for (const [view, url, selector] of [
    ["board", "/", "h1"], ["tasks", "/aufgaben", "h1"], ["protocol", "/#/protokoll", "table"]
  ]) {
    const start = performance.now();
    await page.goto(url);
    await expect(page.locator(selector).first()).toBeVisible();
    metrics.views[view] = Math.round(performance.now() - start);
    expect.soft(metrics.views[view], view).toBeLessThan(5000);
  }
}
