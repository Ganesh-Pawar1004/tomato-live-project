import { track } from "../realtime.js";
import { buildErrorObj, rrLogger } from "../utilities/logger.js";

export async function controller(req, res, next) {
  const base = { method: req.method, path: req.originalUrl || req.path, actorId: req.actor?.id, role: req.actor?.role, orderId: req.params.id };
  rrLogger("INFO", req.correlationId, "START get-orders-track-controller", "START", "Controller get-orders-track-controller", base);
  rrLogger("TRACE", req.correlationId, "BEFORE_REQUEST get-orders-track-controller", "BEFORE_REQUEST", "Controller get-orders-track-controller request input", base);
  rrLogger("TRACE", req.correlationId, "BEFORE_TRANSFORM get-orders-track-controller", "BEFORE_TRANSFORM", "Controller get-orders-track-controller calls realtime service", base);
  try {
    await track(req, res);
    rrLogger("TRACE", req.correlationId, "AFTER_TRANSFORM get-orders-track-controller", "AFTER_TRANSFORM", "Controller get-orders-track-controller received SSE stream", base);
    rrLogger("INFO", req.correlationId, "END get-orders-track-controller", "END", "Controller get-orders-track-controller streaming", base);
  } catch (error) {
    rrLogger(
      "ERROR",
      req.correlationId,
      "ERROR get-orders-track-controller",
      "ERROR",
      "Controller get-orders-track-controller failed",
      base,
      buildErrorObj(error, { severity: "HIGH", raiseIncident: "TRUE", errorCode: String(error.status || 500) })
    );
    next(error);
  }
}
