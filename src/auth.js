import { SignJWT, createRemoteJWKSet, jwtVerify } from "jose";
import { config } from "./config.js";
import { dbQuery, fail, pool } from "./db.js";
import { rrLogger } from "./utilities/logger.js";

const enc = new TextEncoder();
const issuer = config.supabaseUrl?.replace(/\/$/, "") + "/auth/v1";
const jwks = config.supabaseUrl ? createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json")) : null;

export async function evalToken(id) {
  return new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(id).setIssuer("tomato-eval").setAudience("tomato").setIssuedAt().setExpirationTime("24h").sign(enc.encode(config.evalSecret));
}

export async function auth(req, res, next) {
  try {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization || "");
    if (!m) {
      rrLogger("WARN", req.correlationId, "Bearer token missing", "ERROR", "Authentication", {});
      fail(401, "Bearer token required");
    }
    let payload;
    if (config.eval) {
      try {
        ({ payload } = await jwtVerify(m[1], enc.encode(config.evalSecret), { algorithms: ["HS256"], issuer: "tomato-eval", audience: "tomato" }));
      } catch {
        // Eval JWT verification failed; provider verification may still succeed.
      }
    }
    if (!payload && jwks) {
      try {
        ({ payload } = await jwtVerify(m[1], jwks, { issuer, audience: "authenticated" }));
      } catch {
        // Provider verification failed; return a generic invalid-token response below.
      }
    }
    if (!payload || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.sub || "")) {
      rrLogger("WARN", req.correlationId, "JWT validation failed", "ERROR", "Authentication", {});
      fail(401, "Invalid token");
    }
    const actorResult = await dbQuery(pool, req.correlationId, "authentication actor lookup", "SELECT id,role,capacity FROM actors WHERE id=$1", [payload.sub]);
    const actor = actorResult.rows[0];
    if (!actor) {
      rrLogger("WARN", req.correlationId, "Authenticated account not provisioned", "ERROR", "Authorization", { actorId: payload.sub });
      fail(403, "Account not provisioned");
    }
    req.actor = actor;
    rrLogger("DEBUG", req.correlationId, "Authentication succeeded", "AFTER_REQUEST", "Authentication", { actorId: actor.id, role: actor.role });
    next();
  } catch (e) {
    next(e);
  }
}

export function roles(a, ...allowed) {
  if (!allowed.includes(a.role)) fail(403, "Role not permitted");
}

export function access(a, o) {
  if (a.role === "admin" || (a.role === "customer" && a.id === o.customer_id) || (a.role === "restaurant" && a.id === o.restaurant_id) || (a.role === "rider" && a.id === o.rider_id)) return;
  fail(403, "Order not accessible");
}
