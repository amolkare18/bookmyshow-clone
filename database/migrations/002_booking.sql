-- One booking can hold several seats, always for a single show.
CREATE TABLE app.bookings (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id),
  show_id integer NOT NULL REFERENCES app.shows(id),
  seat_count integer NOT NULL CHECK (seat_count > 0),
  total_paise integer NOT NULL CHECK (total_paise > 0),
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'CONFIRMED', 'FAILED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  UNIQUE (show_id, id)
);

CREATE INDEX bookings_by_user ON app.bookings (user_id, created_at DESC);

-- One row per chair per show. This is the row we will lock during checkout.
CREATE TABLE app.show_seats (
  show_id integer NOT NULL,
  seat_id integer NOT NULL,
  screen_id integer NOT NULL,
  price_paise integer NOT NULL CHECK (price_paise > 0),
  booking_id integer,
  PRIMARY KEY (show_id, seat_id),
  -- Both references share screen_id so a show cannot use another room's seats.
  FOREIGN KEY (screen_id, show_id) REFERENCES app.shows(screen_id, id),
  FOREIGN KEY (screen_id, seat_id) REFERENCES app.seats(screen_id, id),
  FOREIGN KEY (show_id, booking_id) REFERENCES app.bookings(show_id, id),
  UNIQUE (show_id, seat_id, booking_id)
);

CREATE INDEX seats_by_booking ON app.show_seats (booking_id);

-- Each demo booking gets one payment result. A failed attempt starts a new booking.
CREATE TABLE app.payments (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id integer NOT NULL UNIQUE REFERENCES app.bookings(id),
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  outcome text NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.tickets (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id integer NOT NULL,
  show_id integer NOT NULL,
  seat_id integer NOT NULL,
  UNIQUE (show_id, seat_id),
  -- A ticket must belong to the exact booking that owns the seat.
  FOREIGN KEY (show_id, seat_id, booking_id)
    REFERENCES app.show_seats(show_id, seat_id, booking_id)
);

-- Compute availability at read time. An expired reservation frees the seat
-- even if no background job has run and the old booking_id is still there.
CREATE VIEW app.seat_availability AS
SELECT ss.show_id, ss.seat_id, s.row_label, s.seat_number, ss.price_paise,
  CASE
    WHEN b.status = 'CONFIRMED' THEN 'BOOKED'
    WHEN b.status = 'PENDING' AND b.expires_at > statement_timestamp() THEN 'HELD'
    ELSE 'AVAILABLE'
  END AS availability
FROM app.show_seats ss
JOIN app.seats s ON s.id = ss.seat_id
LEFT JOIN app.bookings b ON b.id = ss.booking_id;
