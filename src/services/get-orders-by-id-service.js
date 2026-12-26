import { access } from "../auth.js";
import { fail, pool, snapshot } from "../utilities/database.js";
import { logService } from "../utilities/logger.js";

export async function execute(req) {
  const o = await snapshot(pool, req.params.id);
  if (!o) fail(404, "Order not found");
  access(req.actor, o);
  logService(req.correlationId, "get-orders-by-id-service", "COMPLETE", { orderId: o.id, status: o.status, actorId: req.actor.id });
  return { status: 200, body: o };
}
