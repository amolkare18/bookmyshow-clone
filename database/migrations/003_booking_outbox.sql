-- One BookingConfirmed event per booking. The sole demo consumer records its
-- receipt here so duplicate Kafka deliveries survive a worker restart safely.
CREATE TABLE IF NOT EXISTS app.booking_outbox (
  booking_id integer PRIMARY KEY REFERENCES app.bookings(id) ON DELETE CASCADE,
  event_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  notified_at timestamptz
);

CREATE INDEX IF NOT EXISTS unpublished_bookings
  ON app.booking_outbox (created_at) WHERE published_at IS NULL;
