import { access, roles } from "../auth.js";
import { fail, history, lockOrder, snapshot, tx } from "../utilities/database.js";
import { logService } from "../utilities/logger.js";
import * as v from "../validation.js";

export async function execute(req) {
  const { status } = v.statusInput.parse(req.body),
    id = req.params.id;
  logService(req.correlationId, "post-orders-status-service", "START", { orderId: id, targetStatus: status, actorId: req.actor.id, role: req.actor.role });
  const result = await tx(async (c) => {
    const o = await lockOrder(c, id);
    access(req.actor, o);
    if (status === "CANCELLED") {
      roles(req.actor, "customer", "admin");
      if (!["PLACED", "ACCEPTED"].includes(o.status)) fail(409, "Cannot cancel");
      if (o.paid) fail(409, "Paid cancellation requires refund workflow");
    } else {
      const prev = { ACCEPTED: "PLACED", READY: "ACCEPTED", PICKED_UP: "READY", DELIVERED: "PICKED_UP" }[status];
      if (o.status !== prev) fail(409, "Illegal transition");
      if (["ACCEPTED", "READY"].includes(status)) roles(req.actor, "restaurant", "admin");
      else {
        roles(req.actor, "rider", "admin");
        if (!o.rider_id) fail(409, "Rider not assigned");
      }
      if (status === "ACCEPTED" && !o.paid) fail(409, "Payment required");
    }
    await c.query(`UPDATE orders SET status=$2,updated=clock_timestamp(),ready_at=CASE WHEN $2='READY' THEN clock_timestamp() ELSE ready_at END WHERE id=$1`, [id, status]);
    if (status === "READY") await c.query("INSERT INTO dispatch_jobs(order_id,due) VALUES($1,clock_timestamp()) ON CONFLICT DO NOTHING", [id]);
    await history(c, id, status);
    return snapshot(c, id);
  }, req.correlationId);
  logService(req.correlationId, "post-orders-status-service", "COMPLETE", { orderId: id, status: result.status });
  return { status: 200, body: result };
}
