import { access } from "./auth.js";
import { pool, snapshot } from "./db.js";
import { buildErrorObj, rrLogger } from "./utilities/logger.js";

const subscribers = new Map();
let listener;
let stopped = false;
let retry;
const broadcastCache = new Map();

export function startListener() {
  const connect = async () => {
    if (stopped) return;
    try {
      const { default: pg } = await import("pg");
      const { config } = await import("./config.js");
      const postgresSsl = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === "false" ? { rejectUnauthorized: false } : undefined;
      const c = new pg.Client({
        connectionString: process.env.LISTEN_DATABASE_URL || config.db,
        ...(postgresSsl ? { ssl: postgresSsl } : {}),
      });
      listener = c;
      const reconnect = () => {
        if (listener !== c) return;
        listener = null;
        c.end().catch(() => {});
        if (!stopped) retry = setTimeout(connect, 2000);
      };
      c.on("error", (e) => {
        rrLogger("WARN", "realtime-listener", "Postgres LISTEN listener error", "ERROR", "Realtime listener", {}, buildErrorObj(e, { severity: "MEDIUM", raiseIncident: "FALSE" }));
        reconnect();
      });
      c.on("end", reconnect);
      c.on("notification", (msg) => {
        if (msg.channel === "order_updates") {
          let event;
          try {
            event = JSON.parse(msg.payload);
          } catch {
            event = { orderId: msg.payload, correlationId: "realtime-listener" };
          }
          broadcast(event.orderId, event.correlationId).catch(() => {});
        }
      });
      await c.connect();
      await c.query("LISTEN order_updates");
      rrLogger("INFO", "realtime-listener", "Realtime listener connected", "START", "Realtime listener", { channel: "order_updates" });
    } catch (e) {
      rrLogger("WARN", "realtime-listener", "Realtime listener unavailable", "RETRY", "Realtime listener", {}, buildErrorObj(e, { severity: "MEDIUM", raiseIncident: "FALSE" }));
      if (listener) {
        listener.end().catch(() => {});
        listener = null;
      }
      if (!stopped) retry = setTimeout(connect, 2000);
    }
  };
  connect();
}

async function broadcast(id, correlationId) {
  const corr = correlationId || "realtime-listener";
  if (!subscribers.has(id)) return;
  if (broadcastCache.has(id)) return;
  broadcastCache.set(id, true);
  try {
    const data = await snapshot(pool, id, corr);
    if (!data) return;
    for (const send of subscribers.get(id) || []) send(data, corr);
  } catch (e) {
    rrLogger("ERROR", corr, "SSE broadcast failed", "ERROR", "Realtime broadcast", { orderId: id }, buildErrorObj(e, { severity: "MEDIUM", raiseIncident: "FALSE" }));
  } finally {
    setImmediate(() => broadcastCache.delete(id));
  }
}

export function stopListener() {
  stopped = true;
  clearTimeout(retry);
  if (listener) listener.end().catch(() => {});
}
export async function track(req, res) {
  const id = req.params.id;
  const o = await snapshot(pool, id, req.correlationId);
  if (!o) {
    res.status(404).json({ error: { code: "404", message: "Order not found", correlationId: req.correlationId } });
    return;
  }
  access(req.actor, o);
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  let closed = false,
    backpressured = false,
    queued = false;
  const write = (data) => {
    if (closed || res.destroyed) return;
    if (backpressured) {
      queued = true;
      return;
    }
    backpressured = !res.write(`event: order\ndata: ${JSON.stringify(data)}\n\n`);
  };
  res.once("drain", () => {
    backpressured = false;
    if (queued && !closed) {
      queued = false;
      broadcast(id, req.correlationId).catch(() => {});
    }
  });
  const send = (data) => write(data);
  if (!subscribers.has(id)) subscribers.set(id, new Set());
  subscribers.get(id).add(send);
  const timer = setInterval(() => broadcast(id, req.correlationId).catch(() => {}), 5000);
  res.on("close", () => {
    closed = true;
    clearInterval(timer);
    const s = subscribers.get(id);
    s?.delete(send);
    if (s?.size === 0) subscribers.delete(id);
    rrLogger("INFO", req.correlationId, "SSE connection closed", "END", "Realtime stream", { orderId: id });
  });
  rrLogger("INFO", req.correlationId, "SSE connection opened", "START", "Realtime stream", { orderId: id });
  await broadcast(id, req.correlationId);
}
