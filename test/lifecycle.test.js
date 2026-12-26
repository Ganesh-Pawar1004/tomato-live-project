import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { call, pay, post } from "../scripts/client.js";
test("live API: idempotency, payment, dispatch and lifecycle", { skip: process.env.RUN_INTEGRATION !== "true" }, async () => {
  const near = { lat: 18.52, lng: 73.85 };
  const a = await post("/api/eval/actors", null, { riders: 1, restaurants: 1, customers: 1, near, rider_capacity: 1 });
  const c = a.customers[0],
    r = a.restaurants[0],
    d = a.riders[0],
    key = randomUUID();
  const body = { restaurant_id: r.id, total: 12300, restaurant_location: near, delivery_location: near };
  const create = () => post("/api/orders", c.token, body, { "Idempotency-Key": key });
  const [o, again] = await Promise.all([create(), create()]);
  assert.equal(o.id, again.id);
  await assert.rejects(post(`/api/orders/${o.id}/status`, r.token, { status: "ACCEPTED" }), /409/);
  await pay(o.id, o.total);
  await post(`/api/orders/${o.id}/status`, r.token, { status: "ACCEPTED" });
  await post(`/api/orders/${o.id}/status`, r.token, { status: "READY" });
  let f;
  for (let i = 0; i < 50 && !f; i++) {
    const x = await call(`/api/riders/${d.id}/offers`, { token: d.token });
    f = x.offers.find((x) => x.order_id === o.id);
    if (!f) await sleep(200);
  }
  assert.ok(f, "worker must issue offer");
  const path = `/api/riders/${d.id}/offers/${f.offer_id}/accept`;
  const [x, y] = await Promise.all([post(path, d.token), post(path, d.token)]);
  assert.equal(x.rider_id, d.id);
  assert.equal(y.rider_id, d.id);
  await post(`/api/riders/${d.id}/location`, d.token, { ...near, seq: 1 });
  await assert.rejects(post(`/api/riders/${d.id}/location`, d.token, { ...near, seq: 1 }), /409/);
  await post(`/api/orders/${o.id}/status`, d.token, { status: "PICKED_UP" });
  await post(`/api/orders/${o.id}/status`, d.token, { status: "DELIVERED" });
  assert.equal((await call(`/api/orders/${o.id}`, { token: c.token })).status, "DELIVERED");
});
