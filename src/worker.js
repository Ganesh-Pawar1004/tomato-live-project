import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { pool } from "./db.js";
import { dispatchOne } from "./dispatch.js";
import { buildErrorObj, rrLogger } from "./utilities/logger.js";

let stopping = false;
const concurrency = Math.max(1, Math.min(20, Number(process.env.WORKER_CONCURRENCY || 4)));
const workerCorrelationId = `worker-${randomUUID()}`;
for (const s of ["SIGTERM", "SIGINT"])
  process.on(s, () => {
    stopping = true;
  });
rrLogger("INFO", workerCorrelationId, "Dispatch worker started", "START", "Worker startup", { concurrency });
while (!stopping) {
  const correlationId = `${workerCorrelationId}-batch-${randomUUID()}`;
  try {
    const results = await Promise.all(Array.from({ length: concurrency }, () => dispatchOne(correlationId)));
    if (results.every((x) => !x)) await sleep(Number(process.env.WORKER_IDLE_MS || 200));
  } catch (e) {
    rrLogger("ERROR", correlationId, "Dispatch worker iteration failed", "ERROR", "Worker loop", { concurrency }, buildErrorObj(e, { severity: "HIGH", raiseIncident: "TRUE" }));
    await sleep(1000);
  }
}
await pool.end();
rrLogger("INFO", workerCorrelationId, "Dispatch worker stopped", "END", "Worker shutdown", { concurrency });
