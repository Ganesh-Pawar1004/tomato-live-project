import { support } from "../support.js";
import { logService } from "../utilities/logger.js";
import * as v from "../validation.js";

export async function execute(req) {
  const b = v.supportInput.parse(req.body);
  logService(req.correlationId, "post-support-ask-service", "START", { orderId: b.order_id });
  const body = await support(req.actor, b.order_id, b.question, req.correlationId);
  logService(req.correlationId, "post-support-ask-service", "COMPLETE", { orderId: b.order_id, tool: body.tool });
  return { status: 200, body };
}
