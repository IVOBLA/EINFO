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

  push(fn) {
    if (this.running >= this.concurrency && this.waiting.length >= this.maxQueue) {
      return Promise.reject(new QueueFullError());
    }
    return new Promise((resolve, reject) => {
      this.waiting.push({ fn, resolve, reject });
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
