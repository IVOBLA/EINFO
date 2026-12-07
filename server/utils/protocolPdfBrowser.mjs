// Reuse Chromium across bursts while isolating each print in its own context.
export function createProtocolPdfBrowser(launch, { concurrency = 2, maxWaiting = 16, idleMs = 30_000 } = {}) {
  const waiting = [];
  let active = 0;
  let browserPromise;
  let closing;
  let idle;

  function getBrowser() {
    if (!browserPromise) {
      const current = Promise.resolve(closing).then(launch);
      browserPromise = current;
      const forget = () => {
        if (browserPromise === current) browserPromise = undefined;
      };
      current.then(browser => {
        browser.once("disconnected", forget);
        if (!browser.connected) forget();
      }, forget);
    }
    return browserPromise;
  }

  async function render(work) {
    clearTimeout(idle);
    active++;
    try {
      const browser = await getBrowser();
      const context = await browser.createBrowserContext();
      try {
        return await work(await context.newPage());
      } finally {
        await context.close();
      }
    } finally {
      active--;
      const next = waiting.shift();
      if (next) next();
      else if (!active && browserPromise) {
        idle = setTimeout(() => {
          const unused = browserPromise;
          browserPromise = undefined;
          closing = unused?.then(browser => browser.close()).catch(() => {});
        }, idleMs);
        idle.unref();
      }
    }
  }

  return function withPage(work) {
    if (active < concurrency) return render(work);
    if (waiting.length >= maxWaiting) {
      return Promise.reject(Object.assign(Error("PDF-Druck ausgelastet. Bitte erneut versuchen."), { status: 503 }));
    }
    return new Promise((resolve, reject) => {
      waiting.push(() => render(work).then(resolve, reject));
    });
  };
}
