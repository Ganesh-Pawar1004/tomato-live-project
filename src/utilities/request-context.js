import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();

export function runWithCorrelationId(correlationId, callback) {
  return storage.run({ correlationId }, callback);
}

export function currentCorrelationId() {
  return storage.getStore()?.correlationId || "N/A";
}
