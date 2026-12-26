import { setTimeout as sleep } from "node:timers/promises";
import { rrLogger } from "../src/utilities/logger.js";
import { call, makeOrder, post } from "./client.js";

const n = Number(process.env.ORDERS || 300);
const nr = Number(process.env.RIDERS || 100);
const near = { lat: 18.52, lng: 73.85 };
const started = Date.now();
const actors = await post("/api/eval/actors", null, { riders: nr, restaurants: 1, customers: 1, near, rider_capacity: Number(process.env.RIDER_CAPACITY || 2) });
const orders = [];
const assigned = new Map();
let stopped = false;
let seq = 0;
const latencies = [];

const ping = async () => {
  seq++;
  for (let i = 0; i < actors.riders.length; i += 10) {
    const batch = actors.riders.slice(i, i + 10);
    await Promise.all(
      batch.map((r, batchIndex) => {
        const riderIndex = i + batchIndex;
        return post(`/api/riders/${r.id}/location`, r.token, {
          lat: near.lat + Math.sin(seq / 5 + riderIndex) * 0.001,
          lng: near.lng + Math.cos(seq / 5 + riderIndex) * 0.001,
          seq,
        });
      })
    );
  }
};

const heartbeat = (async () => {
  while (!stopped) {
    await ping();
    await sleep(5000);
  }
})();

try {
  for (let i = 0; i < n; i += 10) {
    orders.push(...(await Promise.all(Array.from({ length: Math.min(10, n - i) }, (_, j) => makeOrder(actors, i + j, near)))));
  }
  const deadline = Date.now() + 120000;
  let completed = 0;
  while (completed < n && Date.now() < deadline) {
    await Promise.all(
      actors.riders.map(async (r) => {
        const offerStart = Date.now();
        const { offers } = await call(`/api/riders/${r.id}/offers`, { token: r.token });
        if (offers.length) latencies.push(Date.now() - offerStart);
        for (const f of offers) {
          try {
            const o = await post(`/api/riders/${r.id}/offers/${f.offer_id}/accept`, r.token);
            if (assigned.has(o.id) && assigned.get(o.id) !== r.id) throw Error("DOUBLE ASSIGNMENT");
            assigned.set(o.id, r.id);
            await post(`/api/orders/${o.id}/status`, r.token, { status: "PICKED_UP" });
            await post(`/api/orders/${o.id}/status`, r.token, { status: "DELIVERED" });
            completed++;
          } catch (e) {
            if (String(e).includes("DOUBLE ASSIGNMENT")) throw e;
            rrLogger("WARN", "N/A", "Simulator offer operation failed", "ERROR", "Load simulator", { riderId: r.id }, e instanceof Error ? e : Error(String(e)));
          }
        }
      })
    );
    await sleep(300);
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length * 0.5)] || 0;
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
  rrLogger("INFO", "N/A", "Simulator completed", "END", "Load simulator", {
    created: orders.length,
    completed,
    uniqueAssignments: assigned.size,
    durationMs: Date.now() - started,
    p50Ms: p50,
    p95Ms: p95,
  });
  if (completed !== n || assigned.size !== n) process.exitCode = 1;
} finally {
  stopped = true;
  await heartbeat;
}
