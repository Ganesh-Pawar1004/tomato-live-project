import { randomUUID } from "node:crypto";
import { runWithCorrelationId } from "../utilities/request-context.js";

export function checkAndSetCorrelationId(req, res, next) {
  const supplied = req.get("correlationid");
  req.correlationId = supplied && /^[a-zA-Z0-9._-]{1,128}$/.test(supplied) ? supplied : randomUUID();
  req.startedAt = Date.now();
  res.set("correlationid", req.correlationId);
  runWithCorrelationId(req.correlationId, () => next());
}
