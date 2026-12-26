import { roles } from "../auth.js";
import { dbQuery, fail, pool } from "../utilities/database.js";
import { logService } from "../utilities/logger.js";

export async function execute(req) {
  roles(req.actor, "rider");
  if (req.actor.id !== req.params.id) fail(403, "Not your rider");
  logService(req.correlationId, "get-riders-offers-service", "START", { riderId: req.params.id });
  const result = await dbQuery(
    pool,
    req.correlationId,
    "rider pending offers",
    `SELECT id AS offer_id,order_id FROM offers WHERE rider_id=$1 AND state='PENDING' AND expires>clock_timestamp() ORDER BY created`,
    [req.params.id]
  );
  logService(req.correlationId, "get-riders-offers-service", "COMPLETE", { riderId: req.params.id, offerCount: result.rows.length });
  return { status: 200, body: { offers: result.rows } };
}
