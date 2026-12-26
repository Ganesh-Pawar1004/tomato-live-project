import { createClient } from "redis";
import { config } from "../config.js";
import { buildErrorObj, rrLogger } from "./logger.js";
import { currentCorrelationId } from "./request-context.js";
let client;
const corr = (correlationId) => correlationId || currentCorrelationId();

export async function connectCache(correlationId) {
  const c = corr(correlationId);
  if (!config.redis) return;
  client = createClient({ url: config.redis });
  client.on("error", (e) => rrLogger("ERROR", c, "Redis error", "ERROR", "Cache connection", {}, buildErrorObj(e, { severity: "MEDIUM", raiseIncident: "FALSE" })));
  try {
    await client.connect();
    rrLogger("INFO", c, "Redis cache connected", "START", "Cache connection", {});
  } catch (e) {
    client = undefined;
    rrLogger("ERROR", c, "Redis cache unavailable", "ERROR", "Cache connection", {}, buildErrorObj(e, { severity: "HIGH", raiseIncident: "TRUE", errorCode: "REDIS_UNAVAILABLE" }));
    throw e;
  }
}
export async function closeCache(correlationId) {
  const c = corr(correlationId);
  if (client?.isOpen) {
    await client.quit();
    rrLogger("INFO", c, "Redis cache disconnected", "END", "Cache connection", {});
  }
}
export async function cacheGet(key, correlationId) {
  const c = corr(correlationId);
  if (!client?.isOpen) return null;
  rrLogger("TRACE", c, "BEFORE_REQUEST Redis get", "BEFORE_REQUEST", "Cache operation", { operation: "get", key });
  try {
    const raw = await client.get(key);
    rrLogger("TRACE", c, "AFTER_REQUEST Redis get", "AFTER_REQUEST", "Cache operation", { operation: "get", hit: raw !== null });
    return raw === null ? null : JSON.parse(raw);
  } catch (e) {
    rrLogger("WARN", c, "Redis get failed", "ERROR", "Cache operation", { operation: "get" }, buildErrorObj(e, { severity: "MEDIUM", raiseIncident: "FALSE" }));
    return null;
  }
}
export async function cacheSet(key, value, ttlSeconds, correlationId) {
  const c = corr(correlationId);
  if (!client?.isOpen) return;
  rrLogger("TRACE", c, "BEFORE_REQUEST Redis set", "BEFORE_REQUEST", "Cache operation", { operation: "set", key, ttlSeconds });
  try {
    await client.set(key, JSON.stringify(value), { EX: ttlSeconds });
    rrLogger("TRACE", c, "AFTER_REQUEST Redis set", "AFTER_REQUEST", "Cache operation", { operation: "set", key, ttlSeconds });
  } catch (e) {
    rrLogger("WARN", c, "Redis set failed", "ERROR", "Cache operation", { operation: "set", key }, buildErrorObj(e, { severity: "MEDIUM", raiseIncident: "FALSE" }));
  }
}
export async function cacheDelete(key, correlationId) {
  const c = corr(correlationId);
  if (!client?.isOpen) return;
  try {
    await client.del(key);
    rrLogger("TRACE", c, "AFTER_REQUEST Redis delete", "AFTER_REQUEST", "Cache operation", { operation: "delete", key });
  } catch (e) {
    rrLogger("WARN", c, "Redis delete failed", "ERROR", "Cache operation", { operation: "delete", key }, buildErrorObj(e, { severity: "MEDIUM", raiseIncident: "FALSE" }));
  }
}
export async function incrementRateLimit(key, ttl, correlationId) {
  const c = corr(correlationId);
  if (!client?.isOpen) return null;
  rrLogger("TRACE", c, "BEFORE_REQUEST Redis rate limit", "BEFORE_REQUEST", "Cache operation", { operation: "rate-limit", ttl });
  try {
    const n = await client.eval("local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n", { keys: [key], arguments: [String(ttl)] });
    rrLogger("TRACE", c, "AFTER_REQUEST Redis rate limit", "AFTER_REQUEST", "Cache operation", { operation: "rate-limit", count: n, ttl });
    return n;
  } catch (e) {
    rrLogger("WARN", c, "Redis rate limit failed", "ERROR", "Cache operation", { operation: "rate-limit" }, buildErrorObj(e, { severity: "MEDIUM", raiseIncident: "FALSE" }));
    throw e;
  }
}
