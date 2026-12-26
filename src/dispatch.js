import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { capacity, distance, fail, lockOrder, notify, snapshot, tx } from "./db.js";
import { logService } from "./utilities/logger.js";
import { currentCorrelationId } from "./utilities/request-context.js";

export async function dispatchOne(correlationId) {
  const corr = correlationId || currentCorrelationId();
  logService(corr, "dispatch-service", "START", { operation: "dispatchOne" });
  return tx(async (c) => {
    const {
      rows: [job],
    } = await c.query(`SELECT * FROM dispatch_jobs WHERE due<=clock_timestamp() ORDER BY due FOR UPDATE SKIP LOCKED LIMIT 1`);
    if (!job) return false;
    const o = await lockOrder(c, job.order_id);
    const remove = () => c.query("DELETE FROM dispatch_jobs WHERE order_id=$1", [o.id]);
    if (o.status !== "READY" || o.rider_id) {
      await remove();
      return true;
    }
    await c.query(`UPDATE offers SET state='EXPIRED' WHERE order_id=$1 AND state='PENDING' AND expires<=clock_timestamp()`, [o.id]);
    const {
      rows: [pending],
    } = await c.query(`SELECT expires FROM offers WHERE order_id=$1 AND state='PENDING' AND expires>clock_timestamp()`, [o.id]);
    if (pending) {
      await c.query("UPDATE dispatch_jobs SET due=$2 WHERE order_id=$1", [o.id, pending.expires]);
      return true;
    }
    const {
      rows: [surge],
    } = await c.query(
      `SELECT (SELECT count(*) FROM orders WHERE status='READY')::int AS demand,(SELECT count(*) FROM actors WHERE role='rider' AND last_seen>clock_timestamp()-interval '60 seconds')::int AS supply`
    );
    const demandRatio = surge.demand / Math.max(1, surge.supply);
    const dispatchRadius = config.radius * (demandRatio > 2 ? 1.5 : demandRatio > 1.25 ? 1.25 : 1);
    const latDelta = dispatchRadius / 110.5;
    const lngDelta = dispatchRadius / (111.32 * Math.max(0.15, Math.cos((o.lat * Math.PI) / 180)));
    const routeLngDelta = dispatchRadius / (111.32 * Math.max(0.15, Math.cos((o.lat * Math.PI) / 180)));
    const { rows } = await c.query(
      `SELECT a.id,a.lat,a.lng,
   EXISTS(SELECT 1 FROM orders ao WHERE ao.rider_id=a.id AND ao.status IN ('READY','PICKED_UP') AND abs(ao.drop_lat-$6)<=${dispatchRadius / 111.32} AND abs(ao.drop_lng-$7)<=${routeLngDelta}) AS route_aligned
   FROM actors a WHERE a.role='rider' AND a.last_seen>clock_timestamp()-interval '60 seconds'
   AND a.lat BETWEEN $1 AND $2 AND a.lng BETWEEN $3 AND $4
   AND NOT EXISTS(SELECT 1 FROM offers f WHERE f.order_id=$5 AND f.rider_id=a.id AND f.created>clock_timestamp()-interval '60 seconds')`,
      [Math.max(-90, o.lat - latDelta), Math.min(90, o.lat + latDelta), Math.max(-180, o.lng - lngDelta), Math.min(180, o.lng + lngDelta), o.id, o.lat, o.lng]
    );
    const candidates = rows
      .map((r) => ({ ...r, d: distance(o.lat, o.lng, r.lat, r.lng) }))
      .filter((r) => r.d <= dispatchRadius)
      .sort((a, b) => Number(b.route_aligned) - Number(a.route_aligned) || a.d - b.d || a.id.localeCompare(b.id));
    for (const candidate of candidates) {
      const {
        rows: [r],
      } = await c.query(`SELECT * FROM actors WHERE id=$1 AND role='rider' AND last_seen>clock_timestamp()-interval '60 seconds' FOR UPDATE SKIP LOCKED`, [candidate.id]);
      if (!r || r.lat == null || distance(o.lat, o.lng, r.lat, r.lng) > dispatchRadius || (await capacity(c, r.id)) >= r.capacity) continue;
      await c.query(`INSERT INTO offers(id,order_id,rider_id,state,expires) VALUES($1,$2,$3,'PENDING',clock_timestamp()+interval '30 seconds')`, [randomUUID(), o.id, r.id]);
      await c.query(`UPDATE dispatch_jobs SET due=clock_timestamp()+interval '30 seconds',attempts=attempts+1 WHERE order_id=$1`, [o.id]);
      await notify(c, o.id);
      logService(corr, "dispatch-service", "OFFER_CREATED", {
        orderId: o.id,
        riderId: r.id,
        distanceKm: Number(candidate.d.toFixed(3)),
        dispatchRadiusKm: Number(dispatchRadius.toFixed(3)),
        demandRatio: Number(demandRatio.toFixed(2)),
        routeAligned: candidate.route_aligned,
      });
      return true;
    }
    await c.query(`UPDATE dispatch_jobs SET due=clock_timestamp()+interval '3 seconds',attempts=attempts+1 WHERE order_id=$1`, [o.id]);
    return true;
  }, corr);
}

export async function acceptOffer(rider, id, offerId, correlationId) {
  const corr = correlationId || currentCorrelationId();
  logService(corr, "dispatch-service", "START", { operation: "acceptOffer", orderId: id, riderId: rider, offerId });
  return tx(async (c) => {
    const o = await lockOrder(c, id);
    const {
      rows: [r],
    } = await c.query(`SELECT * FROM actors WHERE id=$1 AND role='rider' AND last_seen>clock_timestamp()-interval '60 seconds' FOR UPDATE`, [rider]);
    const {
      rows: [f],
    } = await c.query(`SELECT *,expires>clock_timestamp() AS valid FROM offers WHERE id=$1 AND order_id=$2 AND rider_id=$3`, [offerId, id, rider]);
    if (!f) fail(404, "Offer not found");
    if (!r) {
      await c.query(`UPDATE offers SET state='EXPIRED' WHERE id=$1 AND state='PENDING'`, [offerId]);
      await c.query(`UPDATE dispatch_jobs SET due=clock_timestamp()+interval '3 seconds' WHERE order_id=$1`, [id]);
      fail(409, "Rider offline");
    }
    if (f.state === "ACCEPTED" && o.rider_id === rider) return snapshot(c, id);
    if (o.status !== "READY" || o.rider_id || f.state !== "PENDING" || !f.valid) fail(409, "Offer expired or unavailable");
    if ((await capacity(c, rider)) >= r.capacity) fail(409, "Rider capacity exceeded");
    const updated = await c.query(`UPDATE offers SET state='ACCEPTED' WHERE id=$1 AND state='PENDING' AND expires>clock_timestamp() RETURNING id`, [offerId]);
    if (!updated.rowCount) fail(409, "Offer expired");
    await c.query(`UPDATE orders SET rider_id=$2,updated=clock_timestamp() WHERE id=$1`, [id, rider]);
    await c.query("DELETE FROM dispatch_jobs WHERE order_id=$1", [id]);
    await notify(c, id);
    logService(corr, "dispatch-service", "OFFER_ACCEPTED", { orderId: id, riderId: rider, offerId });
    return snapshot(c, id);
  }, corr);
}
