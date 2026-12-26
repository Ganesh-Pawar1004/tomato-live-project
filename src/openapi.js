const point = { type: "object", required: ["lat", "lng"], properties: { lat: { type: "number", minimum: -90, maximum: 90 }, lng: { type: "number", minimum: -180, maximum: 180 } } };
const str = { type: "string" },
  uuid = { type: "string", format: "uuid" },
  integer = { type: "integer" };
const obj = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required });
const errorSchema = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message", "correlationId"],
      properties: { code: { type: "string" }, message: { type: "string" }, correlationId: { type: "string" }, details: { type: "array", items: { type: "object", additionalProperties: true } } },
    },
  },
};
const paths = {};
function errorResponse(description) {
  return { description, content: { "application/json": { schema: errorSchema } } };
}
function route(path, method, summary, body, extra = {}) {
  const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: uuid }));
  if (extra.header) params.push({ name: extra.header, in: "header", required: true, schema: str });
  paths[path] ??= {};
  paths[path][method] = {
    summary,
    parameters: params,
    security: extra.public ? [] : [{ bearer: [] }],
    ...(body ? { requestBody: { required: true, content: { "application/json": { schema: body } } } } : {}),
    responses: {
      200: { description: "Success" },
      201: { description: "Created" },
      400: errorResponse("Bad request"),
      401: errorResponse("Authentication required"),
      403: errorResponse("Forbidden"),
      404: errorResponse("Not found"),
      409: errorResponse("Conflict"),
      422: errorResponse("Validation error"),
      429: errorResponse("Rate limit exceeded"),
      500: errorResponse("Internal server error"),
      503: errorResponse("Service unavailable"),
    },
    ...(extra.sse ? { description: "SSE stream of order snapshots; reconnect to receive current state." } : {}),
  };
}
route("/api/orders", "post", "Create order", obj({ restaurant_id: uuid, total: integer, restaurant_location: point, delivery_location: point }), { header: "Idempotency-Key" });
route("/api/orders/{id}", "get", "Get order");
route("/api/orders/{id}/status", "post", "Change order status", obj({ status: { type: "string", enum: ["ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"] } }));
route("/api/orders/{id}/track", "get", "Subscribe to order snapshots", null, { sse: true });
paths["/api/orders/{id}/track"].get.responses["200"] = { description: "SSE order events", content: { "text/event-stream": { schema: { type: "string" } } } };
route("/api/riders/{id}/location", "post", "Update rider location", obj({ ...point.properties, seq: integer }, ["lat", "lng"]));
route("/api/riders/{id}/offers", "get", "List pending offers");
route("/api/riders/{id}/offers/{offerId}/accept", "post", "Accept offer");
route(
  "/api/eval/actors",
  "post",
  "Evaluation only: create actors",
  obj({ riders: integer, restaurants: integer, customers: integer, near: point, rider_capacity: integer }, ["riders", "restaurants", "customers", "near"]),
  { public: true }
);
route("/api/payments/webhook", "post", "Payment provider webhook", obj({ id: str, type: { type: "string", enum: ["payment.succeeded"] }, data: obj({ order_id: uuid, amount: integer }) }), {
  public: true,
  header: "X-Signature",
});
route("/api/support/ask", "post", "Grounded AI support", obj({ order_id: uuid, question: str }));
export const spec = {
  openapi: "3.0.3",
  info: { title: "Tomato Live", version: "1.0.0" },
  components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } }, schemas: { Error: errorSchema } },
  paths,
};
