import { buildErrorObj, rrLogger } from "./logger.js";

export function loggedController(name, execute) {
  return async function (req, res, next) {
    const base = { actorId: req.actor?.id, role: req.actor?.role, method: req.method, path: req.originalUrl || req.path };
    rrLogger("INFO", req.correlationId, `START ${name}`, "START", `Controller ${name}`, base);
    rrLogger("TRACE", req.correlationId, `BEFORE_REQUEST ${name}`, "BEFORE_REQUEST", `Controller ${name} request input`, base);
    rrLogger("TRACE", req.correlationId, `BEFORE_TRANSFORM ${name}`, "BEFORE_TRANSFORM", `Controller ${name} calls service`, base);
    try {
      const result = await execute(req);
      rrLogger("TRACE", req.correlationId, `AFTER_TRANSFORM ${name}`, "AFTER_TRANSFORM", `Controller ${name} received service result`, { ...base, status: result.status });
      rrLogger("TRACE", req.correlationId, `AFTER_REQUEST ${name}`, "AFTER_REQUEST", `Controller ${name} response`, { ...base, status: result.status });
      rrLogger("INFO", req.correlationId, `END ${name}`, "END", `Controller ${name} completed`, { ...base, status: result.status });
      res.status(result.status).json(result.body);
    } catch (error) {
      const status = error.status || 500;
      rrLogger(
        "ERROR",
        req.correlationId,
        `ERROR ${name}`,
        "ERROR",
        `Controller ${name} failed`,
        { ...base, status },
        buildErrorObj(error, { severity: status >= 500 ? "HIGH" : "MEDIUM", raiseIncident: status >= 500 ? "TRUE" : "FALSE", errorCode: String(status) })
      );
      next(error);
    }
  };
}
