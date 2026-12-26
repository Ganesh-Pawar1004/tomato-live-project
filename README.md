# Tomato Live — Node.js backend

Node.js 22, JavaScript ES modules, Express 5, Supabase PostgreSQL, durable SQL dispatch queue, SSE, JWT, Zod, OpenAPI and optional Redis rate limiting. API and worker run as separate processes from the same image.

## Submission summary

Tomato Live provides a PostgreSQL-backed order API with signed payments, role-based JWT authentication and a race-safe dispatch worker. Riders can publish locations and customers can track order state and ETA through authenticated SSE streams. Grounded AI support uses the `get_order_facts` tool, and Redis supplies optional shared rate limiting.

## Local setup

### Prerequisites

- Node.js 22 or later
- Supabase PostgreSQL or compatible PostgreSQL
- Redis, optional for shared rate limiting
- OpenAI API key, optional for support answers

### Configure

```bash
cp .env.example .env
npm install
```

Set secrets in `.env`. Never commit `.env`. The npm scripts automatically load `.env` with `node --env-file=.env`.

Required values:

- `DATABASE_URL`: PostgreSQL connection used by API and worker
- `LISTEN_DATABASE_URL`: direct/session-mode PostgreSQL connection for `LISTEN/NOTIFY`
- `SUPABASE_URL`: Supabase project URL for production JWT verification
- `WEBHOOK_SECRET`: provider webhook HMAC secret
- `JWT_SECRET`: eval HS256 secret of at least 32 characters
- `REDIS_URL`: optional shared Redis rate limiter
- `OPENAI_API_KEY`: optional AI support provider key

For local evaluation:

```dotenv
ENABLE_EVAL=true
JWT_SECRET=<at-least-32-random-characters>
WEBHOOK_SECRET=whsec_aiopen_r2_test
CORS_ORIGIN=*
RUN_EMBEDDED_WORKER=false
WORKER_CONCURRENCY=10
RIDER_CAPACITY=2
```

For public production, keep `ENABLE_EVAL=false` and configure Supabase Auth/JWKS authentication.

### Apply schema and start

```bash
npm run migrate
npm run start
```

Start the dispatch worker in a separate terminal:

```bash
npm run worker
```

For a single-process evaluation deployment, set `RUN_EMBEDDED_WORKER=true`. Do not enable embedded mode while a separate worker service is also running.

Visit `/docs`, `/openapi.json`, `/health/live`, and `/health/ready`.

## API

- `POST /api/eval/actors` (eval only): `{"riders":100,"restaurants":1,"customers":1,"near":{"lat":18.52,"lng":73.85},"rider_capacity":2}`. Returns actor IDs and JWTs.
- `POST /api/orders` (customer): `Idempotency-Key` required; body `{"restaurant_id":"<uuid>","total":25000,"restaurant_location":{"lat":18.52,"lng":73.85},"delivery_location":{"lat":18.53,"lng":73.86}}`. Amounts are integer minor units. Same key and payload returns the same order; different payload returns 409.
- `POST /api/payments/webhook`: `{"id":"evt-1","type":"payment.succeeded","data":{"order_id":"<uuid>","amount":25000}}`. `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + '.' + raw body)>`. Five-minute tolerance. A duplicate valid event returns 200 with `duplicate:true` without reprocessing; conflicting event IDs fail. Amount must match.
- `POST /api/orders/:id/status`: `{"status":"ACCEPTED"}` then `READY` (restaurant), `PICKED_UP` then `DELIVERED` (assigned rider). Admin may perform these transitions. `ACCEPTED` requires payment.
- `POST /api/riders/:id/location`: `{"lat":18.52,"lng":73.85,"seq":1}` every 5 seconds. Sequence is optional; when provided it must increase per rider.
- `GET /api/riders/:id/offers`: `{"offers":[{"offer_id":"...","order_id":"..."}]}`.
- `POST /api/riders/:id/offers/:offerId/accept`: assigned rider accepts an unexpired offer.
- `GET /api/orders/:id`: authorized snapshot with `id`, `status`, `total`, `rider_id`, `rider_location`, `eta_minutes`.
- `GET /api/orders/:id/track`: SSE `order` snapshots, authenticated with bearer token. Reconnect receives a fresh snapshot, not a replay of every intermediate event. Use fetch streaming or an SSE client that supports Authorization headers.
- `POST /api/support/ask`: `{"order_id":"<uuid>","question":"Why is it late?"}`. Requires `OPENAI_API_KEY`; calls the model with a forced order-facts tool and renders the response from authorized database facts, not free-form model text. Delay classifications are operational signals, not confirmed root causes.

Errors: `{"error":{"code":"409","message":"..."}}`.

## Test logins and evaluation access

The evaluation actor endpoint creates test identities and bearer JWTs.

```powershell
curl.exe -X POST http://localhost:8000/api/eval/actors `
  -H "Content-Type: application/json" `
  -d '{"riders":100,"restaurants":1,"customers":1,"near":{"lat":18.52,"lng":73.85},"rider_capacity":2}'
```

Set `ENABLE_EVAL=true` and a `JWT_SECRET` of at least 32 characters before requesting actors. Never enable this endpoint in public production.

Use each returned bearer token as `Authorization: Bearer <token>`:

- Customer: create and read an order.
- Restaurant: accept and mark an order ready.
- Rider: update location and accept offers.
- Admin: provisioned separately through a trusted authentication workflow.

For payment testing, set `WEBHOOK_SECRET=whsec_aiopen_r2_test` only in the isolated evaluator environment. Sign `t + '.' + raw body` with HMAC-SHA256 and send `X-Signature: t=<seconds>,v1=<hex>`.

## Feature status

| Area                                 | Status                      |
| ------------------------------------ | --------------------------- |
| JWT auth and role authorization      | Implemented                 |
| Zod and OpenAPI validation           | Implemented                 |
| Idempotent order creation            | Implemented                 |
| State machine and cancellation       | Implemented                 |
| Rider location ingestion             | Implemented                 |
| Durable dispatch worker              | Implemented                 |
| Offer expiry and repeated acceptance | Implemented                 |
| SSE tracking and ETA                 | Implemented                 |
| Signed payment webhook               | Implemented                 |
| Grounded AI support                  | Implemented                 |
| Redis rate limiting                  | Implemented, optional Redis |
| Surge-aware dispatch radius          | Implemented                 |
| Two-order route batching             | Not implemented             |
| Real payment capture/refunds         | Not implemented             |

## AI usage log

OpenAI is used only by `POST /api/support/ask`. The server forces the model to call the exact tool name `get_order_facts`, receives only authenticated database facts for the requested order, and builds the answer from those facts. The model cannot choose an order ID or invent status, ETA, rider assignment or payment state. If the provider is unavailable or `OPENAI_API_KEY` is absent, the endpoint returns a service error.

## Live deployment

Add the public live URL here before submission:

```text
LIVE_URL=https://<deployment-host>
```

The live service must keep `ENABLE_EVAL=false` for public production unless evaluator-specific access is explicitly intended. It must expose `/docs`, `/openapi.json`, `/health/live` and `/health/ready`.

## Concurrency and dispatch

`READY` and a durable job are written in the same transaction. The worker claims due jobs with `FOR UPDATE SKIP LOCKED`. It locks the order, ranks online riders within the configured radius by great-circle distance, then locks each candidate rider before checking capacity. Active assignments plus unexpired pending offers count against capacity. A partial unique index permits only one pending offer per order. Multiple workers can process different jobs.

An offer expires after 30 seconds. Acceptance locks the order then rider, checks the offer and expiry again, and changes the offer and order atomically. Repeated acceptance by the same rider is idempotent. A late acceptance returns 409. The job retries after expiry, skipping recently offered riders for 60 seconds; when no candidate is available it retries in 3 seconds. A rider silent for 60 seconds is offline for dispatch and ETA. A rider can carry multiple orders up to capacity; route-aware batching is not implemented.

Location updates overwrite one row per rider. A partial coordinate index narrows the latitude search, then exact distance ranking is performed in the worker. This is intended for the stated city-scale workload; benchmark before scaling to a large fleet. For larger fleets consider PostGIS spatial indexes or Redis GEO as a candidate index, retaining PostgreSQL as the assignment authority.

SSE uses PostgreSQL `LISTEN/NOTIFY` across API instances, plus a 5-second refresh to recover missed notifications and reflect offline state. Each connection currently refreshes its snapshot independently. ETA uses straight-line distance × 1.3 at 20 km/h, to the restaurant before pickup and the customer after pickup; it is not traffic-aware. Notifications are not a durable event log.

Redis is optional: set `REDIS_URL` for shared per-IP rate limiting. Redis is not used for assignment correctness. Configure `TRUST_PROXY` or `TRUST_PROXY_NUMBERS` only for a known reverse proxy; Express trust is disabled by default. Set `CORS_ORIGIN` to an exact origin or comma-separated exact origins. The API returns `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` for limited requests. Health and webhook routes are excluded from application rate limiting. Runtime Redis failures fail open for availability, while a configured Redis connection failure blocks startup. Without Redis there is no application rate limiter.

## Cancellation and payments

Customer/admin may cancel an unpaid PLACED order. Paid cancellation is deliberately rejected with 409 pending a refund workflow; there is no real payment capture or refund integration. A paid ACCEPTED order cannot be cancelled in this version. A payment arriving after cancellation is rejected and requires provider-side reconciliation. Implement a durable refund workflow before handling real payments.

## Tests and simulator

Run API and worker against an isolated, migrated eval database.

```bash
npm test
npm run lint
npm run format:check
```

The lifecycle integration test is enabled explicitly:

```powershell
$env:RUN_INTEGRATION='true'
npm test
```

Run load simulations with environment variables:

```powershell
$env:ORDERS='50'
$env:RIDERS='50'
$env:RIDER_CAPACITY='2'
$env:WORKER_CONCURRENCY='10'
npm run simulate

$env:ORDERS='100'
$env:RIDERS='100'
$env:RIDER_CAPACITY='2'
$env:WORKER_CONCURRENCY='10'
npm run simulate

$env:ORDERS='300'
$env:RIDERS='100'
$env:RIDER_CAPACITY='2'
$env:WORKER_CONCURRENCY='10'
npm run simulate
```

The simulator creates eval actors, moving riders, paid orders and dispatch offers. It verifies that every created order is completed and that no order receives multiple assignments. Use a fresh database for each benchmark and report P50/P95 offer polling, created/completed counts, duration and unique assignments. The simulator is a smoke/load driver, not a replacement for dedicated race and expiry tests.

## Deployment

The Docker image contains both API and worker entry points.

### Try Render free tier

A `render.yaml` Blueprint is included for a free/evaluation deployment. It creates one Web Service and runs the dispatch worker inside the same process because free Render instances do not provide a separate always-on worker service.

Set these environment values in Render:

- `DATABASE_URL`
- `LISTEN_DATABASE_URL`
- `SUPABASE_URL`
- `WEBHOOK_SECRET=whsec_aiopen_r2_test`
- `ENABLE_EVAL=true`
- `JWT_SECRET=<32-plus-random-characters>`
- `REDIS_URL`
- `OPENAI_API_KEY`, if AI support is tested

The Blueprint configures:

```text
RUN_EMBEDDED_WORKER=true
WORKER_CONCURRENCY=10
RIDER_CAPACITY=2
CORS_ORIGIN=*
ENABLE_EVAL=true
```

Render deployment steps:

1. Push `render.yaml` to GitHub.
2. Open Render and select **New > Blueprint**.
3. Connect the GitHub repository.
4. Select `render.yaml` and enter the secret environment values.
5. Deploy the service.
6. Open `/health/live` and `/health/ready`.

The startup command applies SQL migrations before launching the API and embedded worker:

```text
node scripts/migrate.js && node src/index.js
```

Free Render instances spin down after inactivity. The first request can be slow, and inactivity stops both API and embedded dispatch processing. Keep `ENABLE_EVAL=false` for public production use. A paid service or separate worker is required for an always-on production deployment.

### API service

```text
Start command: node src/index.js
Health check: /health/live
Readiness check: /health/ready
Port: 8000
RUN_EMBEDDED_WORKER=false
```

### Worker service

```text
Start command: node src/worker.js
WORKER_CONCURRENCY=10
DB_POOL_MAX=10
RUN_EMBEDDED_WORKER=false
```

The API and worker can be deployed as separate processes on Render or another container platform. For a temporary single-process evaluation, set `RUN_EMBEDDED_WORKER=true` on the API service. Do not run embedded and external workers together.

Before deployment:

1. Apply migrations with `npm run migrate` or a one-off migration job.
2. Supply database URLs as secrets.
3. Use direct/session PostgreSQL for `LISTEN_DATABASE_URL`.
4. Configure HTTPS and disable proxy buffering for SSE.
5. Configure a trusted proxy and exact CORS origins in production.
6. Set `ENABLE_EVAL=false` outside an isolated evaluation environment.

Render examples:

- Web Service: API and Swagger UI
- Background Worker: dispatch queue worker
- PostgreSQL: Supabase or another managed PostgreSQL provider
- Redis: managed Redis for shared rate limiting

Supabase free tier is suitable for local/evaluator load tests but is not a guarantee of sustained production throughput.

## Production release gates

This is a production-oriented implementation, not a certified production deployment. Before real traffic: run the integration and concurrency tests against the actual database; configure monitoring, alerts, backups and restore drills, secret rotation, identity provisioning, provider reconciliation/refunds, data retention and incident runbooks. Load-test SSE fan-out and database connection usage. Add traffic-aware routing and route batching if required.

## Repository conventions (refactored)

- `src/routers/*-router.js`: endpoint routing and middleware only. `api-router.js` composes routes. The payment router is mounted before JSON parsing to preserve raw bytes.
- `src/controllers/{method}-{endpoint}-controller.js`: HTTP adapters. Services return `{status, body}`. The SSE controller delegates to the realtime stream handler.
- `src/services/{method}-{endpoint}-service.js`: endpoint business logic, data mapping and orchestration; dispatch, support and realtime modules remain shared domain modules.
- `src/utilities/database.js`: shared PostgreSQL pool, transaction helper, order snapshot and database helpers. `src/db.js` is a compatibility re-export.
- `src/utilities/cache.js`: optional Redis cache and atomic rate-limit helper. Cache is not used as assignment source of truth.
- `src/utilities/logger.js`: `rrLogger` emits structured JSON logs with correlation IDs, bounded messages, sensitive-field redaction and incident metadata. Do not log secrets, raw request bodies or location data.
- `src/utilities/http-call.js`: timeout-bound JSON upstream client for configured URLs.
- `src/error-handling/error-handler.js`: consistent HTTP error envelope.
- `src/pre-request-handlers/`: correlation ID middleware. Input schemas are in `src/validation.js` and called by services.
- `properties/application.properties`: bundled static non-secret application metadata, request size and log length. This file is copied into the container. Deployment-specific settings and secrets are supplied via environment variables, never stored in properties.

Example error: `{"error":{"code":"VALIDATION_ERROR","message":"Invalid request","correlationId":"..."}}`. Pass `correlationid` to reuse an ID; otherwise one is generated and returned in the response header.

Use `rrLogger('INFO', correlationId, 'Order created', 'AFTER_REQUEST', 'Order creation', {orderId})`. Do not log credentials or location data. `REDIS_URL` enables shared per-IP rate limiting; startup fails if a configured Redis connection cannot be established, while runtime Redis failures fail open. Configure `CORS_ORIGIN` for your browser client and configure proxy trust only for known trusted proxies. Rate limits are per IP, so trust proxy settings determine the effective client address.

The bundled properties reader deliberately has no encryption or external property-file loading. Use your deployment platform's secret manager to inject environment variables. `.env` is for local use and must not be committed.

## Troubleshooting TLS

For managed PostgreSQL hosts that present a certificate-chain issue, set `DATABASE_SSL_REJECT_UNAUTHORIZED=false` on all API, listener, migration, and worker processes as a temporary diagnostic. Prefer `true` (the default) once the Session Pooler hostname and CA chain are verified.
