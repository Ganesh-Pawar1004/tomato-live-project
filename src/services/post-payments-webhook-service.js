import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { fail, lockOrder, notify, tx } from "../utilities/database.js";
import { logService } from "../utilities/logger.js";
import * as v from "../validation.js";

export async function execute(req) {
  if (!Buffer.isBuffer(req.body)) fail(400, "JSON body required");
  logService(req.correlationId, "post-payments-webhook-service", "START", { eventSource: "payment-webhook" });
  const m = /^t=(\d+),v1=([a-fA-F0-9]{64})$/.exec(req.get("X-Signature") || "");
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) fail(401, "Invalid signature");
  const expected = createHmac("sha256", config.webhook)
    .update(m[1] + ".")
    .update(req.body)
    .digest();
  const provided = Buffer.from(m[2], "hex");
  if (provided.length !== expected.length || !timingSafeEqual(expected, provided)) fail(401, "Invalid signature");
  let raw;
  try {
    raw = JSON.parse(req.body.toString("utf8"));
  } catch {
    fail(400, "Invalid JSON");
  }
  const b = v.paymentInput.parse(raw);
  const result = await tx(async (c) => {
    const o = await lockOrder(c, b.data.order_id);
    if (Number(o.total) !== b.data.amount) fail(409, "Amount mismatch");
    const inserted = await c.query("INSERT INTO payment_events(id,order_id,amount) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", [b.id, o.id, b.data.amount]);
    if (!inserted.rowCount) {
      const {
        rows: [old],
      } = await c.query("SELECT * FROM payment_events WHERE id=$1", [b.id]);
      if (old.order_id !== o.id || Number(old.amount) !== b.data.amount) fail(409, "Payment event conflict");
      logService(req.correlationId, "post-payments-webhook-service", "COMPLETE", { orderId: o.id, eventId: b.id, duplicate: true });
      return { duplicate: true };
    }
    if (o.status === "CANCELLED") fail(409, "Order cancelled; refund required");
    if (o.paid) {
      logService(req.correlationId, "post-payments-webhook-service", "COMPLETE", { orderId: o.id, eventId: b.id, alreadyPaid: true });
      return { already_paid: true };
    }
    await c.query("UPDATE orders SET paid=true,updated=clock_timestamp() WHERE id=$1", [o.id]);
    await notify(c, o.id);
    logService(req.correlationId, "post-payments-webhook-service", "COMPLETE", { orderId: o.id, eventId: b.id, paid: true });
    return { duplicate: false };
  }, req.correlationId);
  return { status: 200, body: { ok: true, ...result } };
}
