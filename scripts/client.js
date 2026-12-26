import { createHmac, randomUUID } from "node:crypto";
export const base = process.env.BASE_URL || "http://localhost:8000";
export const secret = process.env.WEBHOOK_SECRET;
export async function call(path, { method = "GET", token, body, headers = {} } = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  const data = await r.json();
  if (!r.ok) throw Error(`${method} ${path}: ${r.status} ${JSON.stringify(data)}`);
  return data;
}
export async function pay(id, amount) {
  if (!secret) throw Error("Set WEBHOOK_SECRET");
  const body = { id: randomUUID(), type: "payment.succeeded", data: { order_id: id, amount } };
  const t = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", secret)
    .update(t + "." + JSON.stringify(body))
    .digest("hex");
  return call("/api/payments/webhook", { method: "POST", body, headers: { "X-Signature": `t=${t},v1=${sig}` } });
}
export const post = (path, token, body, headers) => call(path, { method: "POST", token, body, headers });
export async function makeOrder(actors, i, near) {
  const c = actors.customers[i % actors.customers.length],
    r = actors.restaurants[0];
  const o = await post(
    "/api/orders",
    c.token,
    { restaurant_id: r.id, total: 25000, restaurant_location: near, delivery_location: { lat: near.lat + 0.01, lng: near.lng + 0.01 } },
    { "Idempotency-Key": randomUUID() }
  );
  await pay(o.id, o.total);
  await post(`/api/orders/${o.id}/status`, r.token, { status: "ACCEPTED" });
  await post(`/api/orders/${o.id}/status`, r.token, { status: "READY" });
  return o;
}
