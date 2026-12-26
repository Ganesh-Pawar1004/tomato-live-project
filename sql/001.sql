CREATE TABLE IF NOT EXISTS actors (
 id uuid PRIMARY KEY, role text NOT NULL CHECK(role IN ('customer','restaurant','rider','admin')),
 capacity integer NOT NULL DEFAULT 0 CHECK(capacity BETWEEN 0 AND 100),
 lat double precision CHECK(lat BETWEEN -90 AND 90), lng double precision CHECK(lng BETWEEN -180 AND 180),
 last_seen timestamptz, seq bigint NOT NULL DEFAULT -1,
 CHECK(role <> 'rider' OR capacity > 0)
);
ALTER TABLE actors ADD COLUMN IF NOT EXISTS seq bigint NOT NULL DEFAULT -1;
CREATE INDEX IF NOT EXISTS rider_geo ON actors(lat,lng) WHERE role='rider';
CREATE TABLE IF NOT EXISTS orders (
 id uuid PRIMARY KEY, customer_id uuid NOT NULL REFERENCES actors(id), restaurant_id uuid NOT NULL REFERENCES actors(id),
 total bigint NOT NULL CHECK(total>0), status text NOT NULL CHECK(status IN ('PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED')),
 paid boolean NOT NULL DEFAULT false, rider_id uuid REFERENCES actors(id),
 lat double precision NOT NULL, lng double precision NOT NULL, drop_lat double precision NOT NULL, drop_lng double precision NOT NULL,
 created timestamptz NOT NULL DEFAULT clock_timestamp(), updated timestamptz NOT NULL DEFAULT clock_timestamp(), ready_at timestamptz,
 idem_key text NOT NULL, request_hash text NOT NULL, UNIQUE(customer_id,idem_key)
);
CREATE INDEX IF NOT EXISTS rider_active ON orders(rider_id) WHERE status IN ('READY','PICKED_UP');
CREATE TABLE IF NOT EXISTS offers (
 id uuid PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), rider_id uuid NOT NULL REFERENCES actors(id),
 state text NOT NULL CHECK(state IN ('PENDING','ACCEPTED','EXPIRED','CANCELLED')),
 expires timestamptz NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_offer ON offers(order_id) WHERE state='PENDING';
CREATE INDEX IF NOT EXISTS rider_pending ON offers(rider_id,expires) WHERE state='PENDING';
CREATE INDEX IF NOT EXISTS order_offer_history ON offers(order_id,rider_id,created);
CREATE TABLE IF NOT EXISTS dispatch_jobs (
 order_id uuid PRIMARY KEY REFERENCES orders(id), due timestamptz NOT NULL, attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS jobs_due ON dispatch_jobs(due);
CREATE TABLE IF NOT EXISTS payment_events (
 id text PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), amount bigint NOT NULL, received timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS order_history (
 id bigserial PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), status text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS history_order ON order_history(order_id,id);
