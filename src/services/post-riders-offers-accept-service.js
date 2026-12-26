import { roles } from "../auth.js";
import { acceptOffer } from "../dispatch.js";
import { dbQuery, fail, pool } from "../utilities/database.js";
import { logService } from "../utilities/logger.js";

export async function execute(req) {
  roles(req.actor, "rider");
  if (req.actor.id !== req.params.id) fail(403, "Not your rider");
  const result = await dbQuery(pool, req.correlationId, "offer lookup", "SELECT order_id FROM offers WHERE id=$1 AND rider_id=$2", [req.params.offerId, req.params.id]);
  const f = result.rows[0];
  if (!f) fail(404, "Offer not found");
  logService(req.correlationId, "post-riders-offers-accept-service", "START", { riderId: req.params.id, orderId: f.order_id, offerId: req.params.offerId });
  const body = await acceptOffer(req.params.id, f.order_id, req.params.offerId, req.correlationId);
  logService(req.correlationId, "post-riders-offers-accept-service", "COMPLETE", { riderId: req.params.id, orderId: f.order_id, status: body.status });
  return { status: 200, body };
}
