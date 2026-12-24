-- Only the ephemeral preview database needs a stand-in for Supabase Auth.
\i /demo/local/identity.sql
\i /demo/migrations/001_catalog.sql
\i /demo/migrations/002_booking.sql
\i /demo/migrations/003_booking_outbox.sql
\i /demo/seed.sql
\i /demo/schedule.sql
\i /demo/local/booking.sql
