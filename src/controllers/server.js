import cors from "cors";
import express from "express";
import * as OpenApiValidator from "express-openapi-validator";
import helmet from "helmet";
import swagger from "swagger-ui-express";
import { config } from "../config.js";
import { HttpError, pool } from "../db.js";
import { errorHandler } from "../error-handling/error-handler.js";
import { spec } from "../openapi.js";
import { checkAndSetCorrelationId } from "../pre-request-handlers/check-and-set-correlation-id.js";
import { apiRouter } from "../routers/api-router.js";
import paymentRouter from "../routers/payment-router.js";
import { incrementRateLimit } from "../utilities/cache.js";
import { rrLogger } from "../utilities/logger.js";
import { readProperty } from "../utilities/properties.js";

export class Server {
  constructor() {
    this.app = express();
    this.configure();
  }
  configure() {
    const app = this.app;
    app.disable("x-powered-by");
    if (process.env.TRUST_PROXY_NUMBERS) {
      const hops = Number(process.env.TRUST_PROXY_NUMBERS);
      if (Number.isInteger(hops) && hops >= 1) app.set("trust proxy", hops);
    } else if (process.env.TRUST_PROXY) {
      app.set("trust proxy", process.env.TRUST_PROXY === "true" ? 1 : process.env.TRUST_PROXY);
    } else {
      app.set("trust proxy", false);
    }
    app.use(checkAndSetCorrelationId);
    app.use((req, res, next) => {
      rrLogger("INFO", req.correlationId, "Request started", "START", "HTTP request", { method: req.method, path: req.originalUrl || req.path });
      res.on("finish", () =>
        rrLogger("INFO", req.correlationId, "Request completed", "END", "HTTP request", {
          method: req.method,
          path: req.originalUrl || req.path,
          status: res.statusCode,
          durationMs: Date.now() - req.startedAt,
        })
      );
      next();
    });
    app.use(helmet({ contentSecurityPolicy: false }));
    app.use(
      "/docs",
      helmet.contentSecurityPolicy({
        directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", "data:"], workerSrc: ["'self'", "blob:"] },
      })
    );
    if (process.env.CORS_ORIGIN) {
      const configured = process.env.CORS_ORIGIN.split(",")
        .map((v) => v.trim())
        .filter(Boolean);
      const allowAll = configured.includes("*");
      app.use(
        cors({
          origin: allowAll
            ? false
            : (origin, callback) => {
                if (!origin || configured.includes(origin)) return callback(null, true);
                return callback(null, false);
              },
          credentials: !allowAll,
          methods: ["GET", "POST", "OPTIONS", "HEAD"],
          allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key", "correlationid", "X-Signature"],
          exposedHeaders: ["correlationid", "Retry-After", "X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset"],
          maxAge: 600,
        })
      );
    }
    app.use(async (req, res, next) => {
      if (req.path.startsWith("/health/") || req.path.startsWith("/openapi") || req.path.startsWith("/docs") || req.path === "/api/payments/webhook") return next();
      try {
        const limit = Number(process.env.RATE_LIMIT_PER_MIN || 1200);
        const n = await incrementRateLimit(`rl:${req.ip}:${Math.floor(Date.now() / 60000)}`, 65, req.correlationId);
        const reset = (Math.floor(Date.now() / 60000) + 1) * 60000;
        if (n !== null) {
          res.set("X-RateLimit-Limit", String(limit));
          res.set("X-RateLimit-Remaining", String(Math.max(0, limit - n)));
          res.set("X-RateLimit-Reset", String(Math.ceil(reset / 1000)));
        }
        if (n !== null && n > limit) {
          res.set("Retry-After", "60");
          return next(new HttpError(429, "Rate limit exceeded"));
        }
        next();
      } catch (e) {
        rrLogger("WARN", req.correlationId, "Rate limiter unavailable; failing open", "RETRY", "Rate limit", {}, e);
        next();
      }
    });
    app.get("/health/live", (req, res) => res.json({ ok: true }));
    app.get("/health/ready", async (req, res, next) => {
      rrLogger("TRACE", req.correlationId, "BEFORE_REQUEST database health check", "BEFORE_REQUEST", "Database health", { operation: "SELECT 1" });
      try {
        await pool.query("SELECT 1");
        rrLogger("TRACE", req.correlationId, "AFTER_REQUEST database health check", "AFTER_REQUEST", "Database health", { operation: "SELECT 1" });
        res.json({ ok: true });
      } catch (e) {
        rrLogger("ERROR", req.correlationId, "Database health check failed", "ERROR", "Database health", { operation: "SELECT 1" }, e);
        next(e);
      }
    });
    app.get("/openapi.json", (req, res) => res.json(spec));
    app.use("/docs", swagger.serve, swagger.setup(spec, { explorer: true }));
    app.use("/api", paymentRouter);
    app.use(express.json({ limit: readProperty("request.json.limit") }));
    app.use(OpenApiValidator.middleware({ apiSpec: spec, validateRequests: true, validateResponses: false, validateSecurity: false, ignoreUndocumented: false }));
    app.use("/api", apiRouter());
    app.use((req, res, next) => next(new HttpError(404, "Not found")));
    app.use(errorHandler);
  }
  listen() {
    return this.app.listen(config.port, () => rrLogger("INFO", "N/A", `Server listening on ${config.port}`, "START", "Server startup", { port: config.port }));
  }
}
