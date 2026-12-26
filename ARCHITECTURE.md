# Tomato Live Architecture

## System overview

Tomato Live is an HTTP API plus a durable PostgreSQL dispatch worker. PostgreSQL is the source of truth for order state, rider assignments, offers and payment events. Redis is optional and is used only for shared API rate limiting. PostgreSQL `LISTEN/NOTIFY` powers real-time SSE update notifications.

```mermaid
flowchart LR
  Client[Customer, Rider, Restaurant] --> API[Express API]
  Payment[Payment Provider] -->|Signed webhook| API
  API --> PG[(PostgreSQL)]
  API --> Redis[(Optional Redis)]
  Worker[Dispatch Worker] --> PG
  PG -->|LISTEN/NOTIFY| API
  API -->|SSE| Client
  API -->|Grounded tool call| OpenAI[OpenAI API]
```

## Components

### API process

`src/index.js` starts the Express server and optionally launches an embedded worker.

Responsibilities:

- JWT authentication and role authorization
- OpenAPI and Zod request validation
- Idempotent order creation
- Order state transitions
- Rider location ingestion
- Offer listing and acceptance
- Payment webhook verification
- SSE tracking
- Grounded AI support
- Correlation-ID and structured logging

### Dispatch worker

`src/worker.js` repeatedly claims due dispatch jobs from `dispatch_jobs`.

The worker:

1. Claims a due job with `FOR UPDATE SKIP LOCKED`.
2. Locks the order row.
3. Expires stale offers.
4. Searches online riders in the configured radius.
5. Locks candidate rider rows.
6. Checks active orders and pending offers against rider capacity.
7. Creates a 30-second pending offer.
8. Reschedules the dispatch job if no rider is available or the offer expires.

The worker may be scaled with `WORKER_CONCURRENCY`, but concurrency should remain aligned with the PostgreSQL connection pool and database capacity.

### PostgreSQL

Core tables:

- `actors`: customers, restaurants, riders and admins
- `orders`: order status and delivery information
- `offers`: rider offer state and expiry
- `dispatch_jobs`: durable dispatch queue
- `payment_events`: webhook deduplication
- `order_history`: state audit history

Key safeguards:

- A partial unique index allows only one pending offer per order.
- The dispatch transaction locks order and rider rows consistently.
- Capacity includes active assignments and unexpired pending offers.
- Same-customer/idempotency-key operations are serialized with an advisory lock.
- Payment event IDs are inserted idempotently and checked for order/amount conflicts.

### Redis

Redis is used for shared per-IP rate limiting. It is not the dispatch assignment source of truth.

Keys use the form:

```text
rl:<client-ip>:<minute>
```

A Redis outage fails open for availability. A Redis startup connection failure prevents startup when `REDIS_URL` is configured.

### SSE realtime gateway

The API:

- Authenticates the tracking request.
- Verifies the customer/rider/restaurant/admin relationship.
- Sends an initial order snapshot.
- Subscribes to PostgreSQL `LISTEN/NOTIFY` events.
- Refreshes snapshots every five seconds.
- Removes subscriptions when the response closes.

Notifications are not durable replay events. Reconnecting clients fetch a fresh snapshot.

### AI support contract

`POST /api/support/ask` requires an authorized order ID and customer question. The OpenAI request forces the exact function-tool name `get_order_facts`. The tool implementation is server-controlled and reads only the authenticated order facts; the model cannot select another order or return fabricated state.

## Order state machine

```text
PLACED -> ACCEPTED -> READY -> PICKED_UP -> DELIVERED
                  \-> CANCELLED
PLACED -> CANCELLED
```

Additional rules:

- `ACCEPTED` requires confirmed payment.
- Restaurants may change `PLACED` to `ACCEPTED` and `ACCEPTED` to `READY`.
- Assigned riders may change `READY` to `PICKED_UP` and `PICKED_UP` to `DELIVERED`.
- Admin may perform valid lifecycle transitions.
- Customer/admin cancellation is limited to unpaid `PLACED` or `ACCEPTED` orders.
- Paid cancellation is rejected pending a refund workflow.

## Dispatch concurrency

The offer is created and the rider assignment is reserved atomically inside one transaction.

During acceptance:

1. Lock the order.
2. Lock the rider.
3. Verify the offer belongs to the rider and order.
4. Verify `PENDING` state and expiry.
5. Recheck rider capacity.
6. Atomically change the offer to `ACCEPTED`.
7. Assign the rider to the order.
8. Delete the dispatch job.

A repeated acceptance by the already assigned rider is idempotent. A late or reassigned acceptance returns `409`.

## Location scaling

Each rider ping updates one PostgreSQL actor row with latitude, longitude, timestamp and optional monotonic sequence. Sequence validation prevents stale location updates.

Current scale assumptions:

- PostgreSQL coordinate index narrows candidate searches.
- Worker performs exact distance ranking.
- Rider location writes are intentionally small and atomic.

For larger fleets, add PostGIS or Redis GEO as a candidate index while retaining PostgreSQL assignment transactions as the authority.

## Security

- Eval-only role seeding is disabled unless `ENABLE_EVAL=true`.
- Production JWT verification uses Supabase JWKS.
- Webhook HMAC uses raw request bytes, timestamp tolerance and constant-time digest comparison.
- Sensitive fields are redacted from structured logs.
- CORS uses exact origins or `*` for evaluation.
- Proxy trust is explicit and defaults to disabled.
- Health and payment webhook routes are outside application rate limiting.

## Observability

Structured logs include:

- Timestamp
- Log level
- Environment
- Application name/version
- Correlation ID
- Tracepoint
- Tracepoint description
- Business fields
- Error metadata and incident fields

Trace request lifecycle with:

```text
START -> BEFORE_REQUEST -> BEFORE_TRANSFORM -> AFTER_TRANSFORM -> AFTER_REQUEST -> END
```

Third-party and database operations use `BEFORE_REQUEST`, `AFTER_REQUEST`, `RETRY`, and `ERROR` tracepoints.

## Deployment topology

Recommended production topology:

```mermaid
flowchart LR
  LB[HTTPS Load Balancer] --> API1[API replica]
  LB --> API2[API replica]
  API1 --> PG[(PostgreSQL)]
  API2 --> PG
  API1 --> Redis[(Redis)]
  API2 --> Redis
  W1[Dispatch Worker] --> PG
  W2[Dispatch Worker] --> PG
  PG -->|LISTEN/NOTIFY| API1
  PG -->|LISTEN/NOTIFY| API2
```

Run migrations separately before starting API and worker replicas. Budget PostgreSQL connections across API pools, worker pools and SSE listener connections.

## Operational limits

This repository is production-oriented but is not a complete payment or refund implementation. Before real traffic:

- Add payment reconciliation and refund workflows.
- Load-test SSE fan-out.
- Monitor database connection usage and slow queries.
- Add backups, restore drills and alerting.
- Add route-aware batching and traffic-aware routing if required.
- Verify database and Redis regions and timeouts.
