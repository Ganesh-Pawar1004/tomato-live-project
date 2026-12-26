import { roles } from "../auth.js";
import { fail, tx } from "../utilities/database.js";
import { logService } from "../utilities/logger.js";
import * as v from "../validation.js";

export async function execute(req) {
  roles(req.actor, "rider");
  if (req.actor.id !== req.params.id) fail(403, "Not your rider");
  const b = v.locationInput.parse(req.body);
  logService(req.correlationId, "post-riders-location-service", "START", { riderId: req.params.id, hasSequence: b.seq != null });
  await tx(async (c) => {
    const r = await c.query(
      `WITH updated AS (
    UPDATE actors SET lat=$2,lng=$3,last_seen=clock_timestamp(),seq=COALESCE($4::bigint,seq)
    WHERE id=$1 AND role='rider' AND ($4::bigint IS NULL OR seq<$4)
    RETURNING id
   )
   SELECT (SELECT count(*) FROM updated) AS updated_count,
          COALESCE((SELECT count(*) FROM orders o WHERE o.rider_id=$1 AND o.status IN ('READY','PICKED_UP')),0) AS active_orders`,
      [req.params.id, b.lat, b.lng, b.seq ?? null]
    );
    if (!Number(r.rows[0]?.updated_count)) fail(409, "Stale location sequence");
    await c.query(`SELECT pg_notify('order_updates',id::text) FROM orders WHERE rider_id=$1 AND status IN ('READY','PICKED_UP')`, [req.params.id]);
  }, req.correlationId);
  logService(req.correlationId, "post-riders-location-service", "COMPLETE", { riderId: req.params.id, hasSequence: b.seq != null });
  return { status: 200, body: { ok: true } };
}
