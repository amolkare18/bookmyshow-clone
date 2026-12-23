-- Keep our tables together in a private namespace. Supabase owns auth.users.
CREATE SCHEMA app;
REVOKE ALL ON SCHEMA app FROM PUBLIC;

CREATE TABLE app.movies (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  synopsis text NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  poster_path text
);

-- In this one-city demo a screen includes its cinema's name.
CREATE TABLE app.screens (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cinema_name text NOT NULL,
  screen_name text NOT NULL,
  UNIQUE (cinema_name, screen_name)
);

CREATE TABLE app.seats (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  screen_id integer NOT NULL REFERENCES app.screens(id),
  row_label text NOT NULL,
  seat_number integer NOT NULL CHECK (seat_number > 0),
  UNIQUE (screen_id, row_label, seat_number),
  UNIQUE (screen_id, id)  -- Used by the matching-screen check in show_seats
);

CREATE TABLE app.shows (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  movie_id integer NOT NULL REFERENCES app.movies(id),
  screen_id integer NOT NULL REFERENCES app.screens(id),
  starts_at timestamptz NOT NULL,
  language text NOT NULL,
  UNIQUE (screen_id, starts_at),
  UNIQUE (screen_id, id)
);

CREATE INDEX shows_by_movie ON app.shows (movie_id, starts_at);
