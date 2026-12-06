import { AsyncLocalStorage } from "node:async_hooks";

// Cancellation belongs only to the current regional background cycle.
// Direct requests and ordinary provider deadlines retain their behavior.
const scope = new AsyncLocalStorage();
export const runRegionalRefresh = (signal, fn) => scope.run(signal, fn);
export function regionalFetchSignal(timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const maintenance = scope.getStore();
  return maintenance ? AbortSignal.any([timeout, maintenance]) : timeout;
}
export function checkRegionalRefresh() {
  scope.getStore()?.throwIfAborted();
}
export const isRegionalRefreshCancelled = () => scope.getStore()?.aborted === true;
