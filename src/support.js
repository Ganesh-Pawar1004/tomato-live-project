import { access } from "./auth.js";
import { config } from "./config.js";
import { dbQuery, fail, pool, snapshot } from "./db.js";
import { buildErrorObj, logService, rrLogger } from "./utilities/logger.js";
import { currentCorrelationId } from "./utilities/request-context.js";

export async function support(actor, id, question, correlationId) {
  const corr = correlationId || currentCorrelationId();
  logService(corr, "support-service", "START", { orderId: id, questionLength: question?.length || 0 });
  const o = await snapshot(pool, id);
  if (!o) fail(404, "Order not found");
  access(actor, o);
  const supportFactsSql = [
    "SELECT extract(epoch FROM clock_timestamp()-COALESCE(ready_at,created))::int AS ready_seconds",
    ",(SELECT count(*) FROM order_history WHERE order_id=$1)::int AS history_entries",
    ",(SELECT count(*) FROM offers WHERE order_id=$1)::int AS offer_attempts",
    ",(SELECT count(*) FROM offers WHERE order_id=$1 AND state='EXPIRED')::int AS expired_offers",
    "FROM orders WHERE id=$1",
  ].join(" ");
  const result = await dbQuery(pool, corr, "support order history and offer facts", supportFactsSql, [id]);
  const h = result.rows[0];
  let reason = "NO_CONFIRMED_DELAY";
  if (o.status === "PLACED" && !o.paid) reason = "PAYMENT_PENDING";
  else if (o.status === "READY" && !o.rider_id && h.offer_attempts > 0) reason = h.expired_offers > 0 ? "DISPATCH_RETRIES" : "AWAITING_RIDER";
  else if (o.status === "READY" && !o.rider_id) reason = "AWAITING_RIDER";
  else if (o.rider_location && !o.rider_location.online) reason = "RIDER_OFFLINE";
  else if (o.status === "PICKED_UP" && o.eta_minutes != null && o.eta_minutes > 30) reason = "LONG_TRANSIT";
  else if (o.status === "ACCEPTED" || o.status === "READY") reason = "RESTAURANT_DELAY";
  const facts = {
    id: o.id,
    status: o.status,
    paid: o.paid,
    rider_assigned: !!o.rider_id,
    eta_minutes: o.eta_minutes,
    delay_classification: reason,
    ready_seconds: h.ready_seconds,
    history_entries: h.history_entries,
    offer_attempts: h.offer_attempts,
    expired_offers: h.expired_offers,
  };
  const q = question.toLowerCase();
  let answer = `The order is ${facts.status}.`;
  if (reason === "PAYMENT_PENDING") answer = `Your order is currently ${facts.status} and payment has not yet been confirmed.`;
  else if (reason === "AWAITING_RIDER" || reason === "DISPATCH_RETRIES")
    answer = `Your order is ${facts.status}. It is ready and is awaiting rider assignment${reason === "DISPATCH_RETRIES" ? " after dispatch retries" : ""}.`;
  else if (reason === "RIDER_OFFLINE") answer = "A rider is assigned, but no recent location update is available for the order.";
  else if (reason === "LONG_TRANSIT") answer = `The rider is currently transporting the order and the estimated travel time is ${facts.eta_minutes} minutes.`;
  else if (reason === "RESTAURANT_DELAY") answer = `The order is ${facts.status}${facts.eta_minutes != null ? ` and the current ETA is ${facts.eta_minutes} minutes` : ""}.`;
  else if (facts.eta_minutes != null) answer += ` Estimated travel time: ${facts.eta_minutes} minutes.`;
  else answer += " No current ETA is available.";
  if (!config.openai) {
    const error = Error("AI support is not configured");
    rrLogger(
      "ERROR",
      corr,
      "AI support provider unavailable",
      "ERROR",
      "OpenAI support call",
      { orderId: id, delayClass: reason },
      buildErrorObj(error, { severity: "MEDIUM", raiseIncident: "FALSE", errorCode: "503" })
    );
    fail(503, error.message);
  }
  rrLogger("TRACE", corr, "BEFORE_REQUEST OpenAI chat completion", "BEFORE_REQUEST", "OpenAI support call", { orderId: id, model: config.model });
  let response, data;
  try {
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${config.openai}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: "system", content: "Use only the supplied order facts. Do not invent status, ETA, rider, payment, or delay information." },
          { role: "user", content: question },
        ],
        tools: [
          { type: "function", function: { name: "get_order_facts", description: "Read the authenticated order facts", parameters: { type: "object", properties: {}, additionalProperties: false } } },
        ],
        tool_choice: { type: "function", function: { name: "get_order_facts" } },
      }),
    });
    rrLogger("TRACE", corr, "AFTER_REQUEST OpenAI chat completion", "AFTER_REQUEST", "OpenAI support call", { orderId: id, status: response.status });
    if (!response.ok) throw Error(`AI provider unavailable (${response.status})`);
    data = await response.json();
  } catch (error) {
    rrLogger(
      "ERROR",
      corr,
      "OpenAI support call failed",
      "ERROR",
      "OpenAI support call",
      { orderId: id },
      buildErrorObj(error, { severity: "HIGH", raiseIncident: "TRUE", errorType: "UpstreamHttpError", errorCode: "502" })
    );
    fail(502, "AI provider unavailable");
  }
  const call = data.choices?.[0]?.message?.tool_calls?.find((x) => x.function?.name === "get_order_facts");
  if (!call) {
    const error = Error("AI tool call missing");
    rrLogger("ERROR", corr, "OpenAI tool call missing", "ERROR", "OpenAI support call", { orderId: id }, buildErrorObj(error, { severity: "HIGH", raiseIncident: "TRUE", errorCode: "502" }));
    fail(502, error.message);
  }
  logService(corr, "support-service", "COMPLETE", { orderId: id, delayClass: reason, questionType: /where|eta|arrive/.test(q) ? "ETA" : /delay|why|late/.test(q) ? "DELAY" : "GENERAL" });
  return { answer, facts, tool: "get_order_facts" };
}
