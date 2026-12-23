-- Example purchase for the first Orbit Nine show only, using a fictional user.
INSERT INTO app.bookings (user_id, show_id, seat_count, total_paise, status, expires_at)
SELECT '00000000-0000-4000-8000-000000000001', sh.id, 2, 40000, 'CONFIRMED', now() + interval '5 minutes'
FROM app.shows sh JOIN app.movies m ON m.id = sh.movie_id
WHERE m.title = 'Orbit Nine'
ORDER BY sh.starts_at LIMIT 1;

UPDATE app.show_seats ss SET booking_id = b.id
FROM app.seats s, app.bookings b
WHERE ss.seat_id = s.id AND ss.show_id = b.show_id
  AND s.row_label = 'A' AND s.seat_number IN (1, 2);

INSERT INTO app.payments (booking_id, amount_paise, outcome)
SELECT id, total_paise, 'SUCCESS' FROM app.bookings;

INSERT INTO app.tickets (booking_id, show_id, seat_id)
SELECT booking_id, show_id, seat_id FROM app.show_seats WHERE booking_id IS NOT NULL;
