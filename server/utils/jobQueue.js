// server/utils/jobQueue.js
//
// Kleine Warteschlange: höchstens `concurrency` Aufträge gleichzeitig, weitere warten
// (maximal `maxQueue`). Schützt die CPU des Servers vor parallelen Transkriptionen.

export class QueueFullError extends Error {
  constructor() { super("Warteschlange voll"); this.code = "QUEUE_FULL"; }
}

export class JobQueue {
  constructor({ concurrency = 1, maxQueue = 8 } = {}) {
    this.concurrency = concurrency;
    this.maxQueue = maxQueue;
    this.running = 0;
    this.waiting = [];
  }

  get stats() { return { running: this.running, waiting: this.waiting.length }; }

  /**
   * `low: true` (z. B. Abschnitte einer Audiodatei): wartet hinter allen normalen Aufträgen
   * (Diktat) und zählt nicht gegen maxQueue – der Aufrufer begrenzt selbst.
   */
  push(fn, { low = false } = {}) {
    if (!low && this.running >= this.concurrency && this.waiting.filter((j) => !j.low).length >= this.maxQueue) {
      return Promise.reject(new QueueFullError());
    }
    return new Promise((resolve, reject) => {
      const job = { fn, resolve, reject, low };
      if (low) this.waiting.push(job);
      else {
        const i = this.waiting.findIndex((j) => j.low);
        if (i === -1) this.waiting.push(job); else this.waiting.splice(i, 0, job);
      }
      this.#next();
    });
  }

  #next() {
    while (this.running < this.concurrency && this.waiting.length) {
      const job = this.waiting.shift();
      this.running++;
      Promise.resolve()
        .then(job.fn)
        .then(job.resolve, job.reject)
        .finally(() => { this.running--; this.#next(); });
    }
  }
}
