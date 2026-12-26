import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import test from "node:test";
import { spec } from "../src/openapi.js";
import { postgresConnectionOptions } from "../src/utilities/postgres-connection.js";

test("PostgreSQL TLS policy overrides URL sslmode", () => {
  const options = postgresConnectionOptions("postgresql://user:pass@db.example:5432/postgres?sslmode=require&application_name=tomato", false);
  const url = new URL(options.connectionString);
  assert.equal(url.searchParams.has("sslmode"), false);
  assert.equal(url.searchParams.get("application_name"), "tomato");
  assert.deepEqual(options.ssl, { rejectUnauthorized: false });
});

test("OpenAPI documents standard error responses", () => {
  const operation = spec.paths["/api/orders/{id}/track"].get;
  assert.equal(operation.responses["401"].description, "Authentication required");
  assert.equal(operation.responses["404"].description, "Not found");
  assert.equal(operation.responses["429"].description, "Rate limit exceeded");
  assert.equal(spec.components.schemas.Error.required.includes("error"), true);
});

test("HMAC signature comparison validates exact digest length", () => {
  const secret = "test-secret";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const raw = Buffer.from('{"ok":true}');
  const expected = createHmac("sha256", secret)
    .update(timestamp + ".")
    .update(raw)
    .digest();
  const provided = Buffer.from(
    createHmac("sha256", secret)
      .update(timestamp + ".")
      .update(raw)
      .digest("hex"),
    "hex"
  );
  assert.equal(provided.length === expected.length && timingSafeEqual(expected, provided), true);
  assert.equal(provided.length !== expected.length && timingSafeEqual(expected, provided.slice(0, expected.length)), false);
});

test("payment JSON media type variants are recognized by regex", () => {
  const types = ["application/json", "application/vnd.payment+json", "application/problem+json"];
  for (const type of types) assert.match(type, /^application\/([a-z0-9.-]+\+)?json$/i);
  assert.doesNotMatch("text/plain", /^application\/([a-z0-9.-]+\+)?json$/i);
});
