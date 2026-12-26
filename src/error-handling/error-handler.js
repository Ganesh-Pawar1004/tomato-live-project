import { ZodError } from "zod";
import { HttpError } from "../db.js";
import { buildErrorObj, rrLogger } from "../utilities/logger.js";
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  let status = 500,
    message = "Internal server error",
    code = "INTERNAL_ERROR",
    details;
  if (err instanceof HttpError) {
    status = err.status;
    message = err.message;
    code = String(status);
  } else if (err.status === 404) {
    status = 404;
    message = "Not found";
    code = "404";
  } else if (err.status === 405) {
    status = 405;
    message = "Method not allowed";
    code = "405";
  } else if (err.status && err.errors && Array.isArray(err.errors)) {
    status = err.status === 422 || err.status === 400 ? 400 : err.status;
    message = "Invalid request";
    code = "VALIDATION_ERROR";
    details = err.errors.map((e) => ({ path: e.path, method: e.method, message: String(e.message || "").slice(0, 300) })).slice(0, 20);
  } else if (err instanceof ZodError) {
    status = 422;
    message = "Invalid request";
    code = "VALIDATION_ERROR";
    details = err.issues.map((e) => ({ path: e.path.join("."), message: e.message })).slice(0, 20);
  } else if (err.type === "entity.parse.failed") {
    status = 400;
    message = "Invalid JSON";
    code = "BAD_REQUEST";
  } else if (err.type === "entity.too.large") {
    status = 413;
    message = "Request too large";
    code = "PAYLOAD_TOO_LARGE";
  }
  const fields = { method: req.method, path: req.originalUrl || req.path, status, code };
  if (status >= 500)
    rrLogger(
      "ERROR",
      req.correlationId,
      "Request failed",
      "ERROR",
      "Global error handler",
      fields,
      buildErrorObj(err, { severity: "HIGH", raiseIncident: "TRUE", errorCode: code, incidentWindow: "none" })
    );
  else if (status === 429) rrLogger("WARN", req.correlationId, "Request returned an error", "ERROR", "Global error handler", { ...fields, hasValidationDetails: !!details });
  else rrLogger("DEBUG", req.correlationId, "Request returned an error", "ERROR", "Global error handler", { ...fields, hasValidationDetails: !!details });
  res.status(status).json({ error: { code, message, correlationId: req.correlationId, ...(details ? { details } : {}) } });
}
