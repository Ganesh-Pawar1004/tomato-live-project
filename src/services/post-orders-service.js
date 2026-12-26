import { createHash, randomUUID } from "node:crypto";
import { roles } from "../auth.js";
import { fail, history, snapshot, tx } from "../utilities/database.js";
import { logService } from "../utilities/logger.js";
import * as v from "../validation.js";

export async function execute(req) {
  roles(req.actor, "customer");
  const b = v.orderInput.parse(req.body),
    key = req.get("Idempotency-Key");
  if (!key || key.length > 200) fail(400, "Idempotency-Key required (max 200 chars)");
  const hash = createHash("sha256").update(JSON.stringify(b)).digest("hex");
  logService(req.correlationId, "post-orders-service", "START", { customerId: req.actor.id, restaurantId: b.restaurant_id, total: b.total });
  const result = await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [req.actor.id + ":" + key]);
    const {
      rows: [old],
    } = await c.query("SELECT id,request_hash FROM orders WHERE customer_id=$1 AND idem_key=$2", [req.actor.id, key]);
    if (old) {
      if (old.request_hash !== hash) fail(409, "Idempotency key payload mismatch");
      return snapshot(c, old.id);
    }
    const {
      rows: [r],
    } = await c.query("SELECT id FROM actors WHERE id=$1 AND role='restaurant'", [b.restaurant_id]);
    if (!r) fail(404, "Restaurant not found");
    const id = randomUUID();
    await c.query(`INSERT INTO orders(id,customer_id,restaurant_id,total,status,lat,lng,drop_lat,drop_lng,idem_key,request_hash) VALUES($1,$2,$3,$4,'PLACED',$5,$6,$7,$8,$9,$10)`, [
      id,
      req.actor.id,
      b.restaurant_id,
      b.total,
      b.restaurant_location.lat,
      b.restaurant_location.lng,
      b.delivery_location.lat,
      b.delivery_location.lng,
      key,
      hash,
    ]);
    await history(c, id, "PLACED");
    return snapshot(c, id);
  }, req.correlationId);
  logService(req.correlationId, "post-orders-service", "COMPLETE", { orderId: result.id, status: result.status });
  return { status: 201, body: result };
}
