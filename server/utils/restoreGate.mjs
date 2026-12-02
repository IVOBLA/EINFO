// Gemeinsame Eintrittssperre für HTTP-Schreiber und explizit eingebundene Hintergrundjobs.
export function createRestoreGate() {
  let active = false;
  let inflight = 0;
  const waiters = new Set();
  function begin() {
    if (active) return null;
    inflight++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      inflight--;
      if (inflight === 0) for (const done of [...waiters]) done();
    };
  }
  async function run(fn) {
    const release = begin();
    if (!release) return;
    try { return await fn(); }
    finally { release(); }
  }
  async function enter(timeoutMs = 15000) {
    if (active) throw Object.assign(new Error("Rücksicherung läuft bereits"), {status:409});
    active = true;
    if (!inflight) return;
    try {
      await new Promise((resolve,reject) => {
        const done = () => { clearTimeout(timer); waiters.delete(done); resolve(); };
        const timer = setTimeout(() => {
          waiters.delete(done);
          reject(Object.assign(new Error("Rücksicherung abgebrochen: Schreibvorgänge noch aktiv"), {status:409}));
        },timeoutMs);
        waiters.add(done);
      });
    } catch (e) { active=false; throw e; }
  }
  function leave() { active=false; }
  return {begin,run,enter,leave,get active(){return active;},get inflight(){return inflight;}};
}
