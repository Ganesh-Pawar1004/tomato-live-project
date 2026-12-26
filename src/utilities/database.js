import pg from "pg";
import { config } from "../config.js";
import { buildErrorObj, rrLogger } from "./logger.js";
import { currentCorrelationId } from "./request-context.js";

const postgresSsl = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === "false" ? { rejectUnauthorized: false } : undefined;
export const pool = new pg.Pool({
  connectionString: config.db,
  max: Number(process.env.DB_POOL_MAX || 10),
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  ...(postgresSsl ? { ssl: postgresSsl } : {}),
});
pool.on("error", (e) => rrLogger("ERROR", currentCorrelationId(), "Postgres pool error", "ERROR", "Database pool", {}, buildErrorObj(e, { severity: "HIGH", raiseIncident: "TRUE" })));
export async function tx(fn, correlationId) {
  const corr = correlationId || currentCorrelationId();
  rrLogger("TRACE", corr, "BEFORE_REQUEST database transaction", "BEFORE_REQUEST", "Database transaction", {});
  const c = await pool.connect();
  const started = Date.now();
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    rrLogger("TRACE", corr, "AFTER_REQUEST database transaction", "AFTER_REQUEST", "Database transaction", { durationMs: Date.now() - started });
    rrLogger("TRACE", corr, "END database transaction", "END", "Database transaction", { durationMs: Date.now() - started });
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    rrLogger(
      "ERROR",
      corr,
      "Database transaction rolled back",
      "ERROR",
      "Database transaction",
      { durationMs: Date.now() - started },
      buildErrorObj(e, { severity: "HIGH", raiseIncident: "TRUE", errorCode: String(e.status || e.code || "INTERNAL_ERROR") })
    );
    throw e;
  } finally {
    c.release();
  }
}
export async function dbQuery(connection, correlationId, operation, sql, params = []) {
  const corr = correlationId || currentCorrelationId();
  rrLogger("TRACE", corr, `BEFORE_REQUEST ${operation}`, "BEFORE_REQUEST", "Database query", { operation });
  const started = Date.now();
  try {
    const result = await connection.query(sql, params);
    rrLogger("TRACE", corr, `AFTER_REQUEST ${operation}`, "AFTER_REQUEST", "Database query", { operation, rowCount: result.rowCount ?? result.rows?.length ?? 0, durationMs: Date.now() - started });
    return result;
  } catch (error) {
    rrLogger(
      "ERROR",
      corr,
      `${operation} failed`,
      "ERROR",
      "Database query",
      { operation, durationMs: Date.now() - started },
      buildErrorObj(error, { severity: "HIGH", raiseIncident: "TRUE", errorCode: String(error.code || error.status || "INTERNAL_ERROR") })
    );
    throw error;
  }
}
export async function notify(c, id, correlationId) {
  const corr = correlationId || currentCorrelationId();
  await dbQuery(c, corr, "Postgres notification", "SELECT pg_notify('order_updates',$1)", [JSON.stringify({ orderId: id, correlationId: corr })]);
}
export async function history(c, id, status, correlationId) {
  await dbQuery(c, correlationId || currentCorrelationId(), "order history insert", "INSERT INTO order_history(order_id,status) VALUES($1,$2)", [id, status]);
  await notify(c, id, correlationId);
}
export async function snapshot(c, id, correlationId) {
  const corr = correlationId || currentCorrelationId();
  const {
    rows: [r],
  } = await dbQuery(
    c,
    corr,
    "order snapshot",
    `SELECT o.*, a.lat AS rider_lat,a.lng AS rider_lng,a.last_seen AS rider_seen,(a.last_seen > clock_timestamp()-interval '60 seconds') AS rider_online FROM orders o LEFT JOIN actors a ON a.id=o.rider_id WHERE o.id=$1`,
    [id]
  ).then((x) => x);
  if (!r) return null;
  const { idem_key, request_hash, rider_lat, rider_lng, rider_seen, rider_online, ...o } = r;
  void idem_key;
  void request_hash;
  o.total = Number(o.total);
  o.rider_location = rider_lat == null ? null : { lat: rider_lat, lng: rider_lng, seen: rider_seen, online: !!rider_online };
  const target = o.status === "PICKED_UP" ? [o.drop_lat, o.drop_lng] : [o.lat, o.lng];
  o.eta_minutes =
    o.status === "DELIVERED" ? 0 : !o.rider_location || !rider_online || o.status === "CANCELLED" ? null : Math.max(1, Math.ceil(((distance(rider_lat, rider_lng, ...target) * 1.3) / 20) * 60));
  return o;
}
export function distance(a, b, c, d) {
  const rad = (x) => (x * Math.PI) / 180;
  const h = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (status, message) => {
  throw new HttpError(status, message);
};
export async function lockOrder(c, id, correlationId) {
  const {
    rows: [o],
  } = await dbQuery(c, correlationId || currentCorrelationId(), "lock order", "SELECT * FROM orders WHERE id=$1 FOR UPDATE", [id]);
  if (!o) fail(404, "Order not found");
  return o;
}
export async function capacity(c, id, correlationId) {
  const {
    rows: [r],
  } = await dbQuery(
    c,
    correlationId || currentCorrelationId(),
    "rider capacity",
    `SELECT (SELECT count(*) FROM orders WHERE rider_id=$1 AND status IN ('READY','PICKED_UP'))::int+(SELECT count(*) FROM offers WHERE rider_id=$1 AND state='PENDING' AND expires>clock_timestamp())::int AS used`,
    [id]
  );
  return r.used;
}
