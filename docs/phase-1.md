# Lesson 1 · Follow seat A1 through the app

Start with the [run instructions](../README.md#run-the-current-milestone). This lesson covers the project setup and database design. You can explore all of it without a Supabase account.

## 1. Separate the three jobs

| Location | Job | Why it lives here |
| --- | --- | --- |
| [client](../client/src/App.jsx) | React renders movies, showtime buttons and seat rows. | Changing the layout should never change the database. |
| [server](../server/src/app.js) | Express receives HTTP requests and asks PostgreSQL for data. | Database credentials stay on the server. The API decides what information to return. |
| [database](../database) | SQL defines tables, relationships and example records. | PostgreSQL can reject invalid records even when application code makes a mistake. |

The root [package.json](../package.json) lists the client and server as npm workspaces. One install creates one lockfile. One dev command runs both applications. Vite forwards requests beginning with `/api` to Express on port 3000.

## 2. Model the cinema

Read [001_catalog.sql](../database/migrations/001_catalog.sql) first. A **primary key** identifies a record. A **foreign key** points to a record that must exist. For example, each show has a `movie_id` pointing to one movie. A movie can have many shows.

```mermaid
erDiagram
    MOVIES ||--o{ SHOWS : screens
    SCREENS ||--o{ SHOWS : hosts
    SCREENS ||--o{ SEATS : contains
    SHOWS ||--o{ SHOW_SEATS : offers
    SEATS ||--o{ SHOW_SEATS : appears_in
    USERS ||--o{ BOOKINGS : makes
    SHOWS ||--o{ BOOKINGS : receives
    BOOKINGS o|--o{ SHOW_SEATS : reserves
    BOOKINGS ||--o| PAYMENTS : records
    BOOKINGS ||--o{ TICKETS : issues
    SHOW_SEATS ||--o| TICKETS : admits
```

One screen has 6 rows × 8 chairs. Two screens have 96 physical chairs. The 6 shows each offer 48 seats, giving us 288 rows in `app.show_seats`. The [seed file](../database/seed.sql) creates those rows by joining shows and seats on their common screen ID.

## 3. Give each show its own seats

Open [002_booking.sql](../database/migrations/002_booking.sql). Look at `PRIMARY KEY (show_id, seat_id)`. The **pair** must be unique. The same seat ID can appear again under a different show ID.

| Movie | Show in IST | Physical chair | Current booking | Availability |
| --- | --- | --- | --- | --- |
| Orbit Nine | 6 PM | Screen 1, A1 | Confirmed | BOOKED |
| Orbit Nine | 9 PM | Screen 1, A1 | Empty | AVAILABLE |

If availability were one column on `seats`, selling A1 for 6 PM would change it for every screening. Keeping the booking reference on `show_seats` solves that problem. The two foreign keys sharing `screen_id` also prevent Screen 2's chairs from being offered for Screen 1.

## 4. Separate the booking, payment and tickets

The [local example](../database/local/booking.sql) models one customer purchasing A1 and A2 at 6 PM.

- **One booking** groups both seats under one user and show.
- **One payment** records ₹400 as 40,000 integer paise. A unique booking ID prevents a second payment record.
- **Two tickets** record one admission per chair. The unique show and seat pair prevents duplicate tickets.

The `app.seat_availability` view is a saved SQL query. It reports BOOKED for a confirmed booking and HELD for a pending booking whose deadline is in the future. Otherwise it reports AVAILABLE. No timer has to update a row at the exact second a hold expires.

These rules are only part of checkout. A later lesson will lock rows with `FOR UPDATE`, check the hold owner and deadline again, verify the amount and create tickets after successful payment. There is no booking endpoint yet.

## 5. Trace a button click

1. Open [the shows endpoint](http://127.0.0.1:3000/api/shows). Find the two Orbit Nine records. Their movie IDs match, their show IDs differ.
2. In [React](../client/src/App.jsx), clicking a time updates the selected show. `SeatMap` fetches `/api/shows/<id>/seats` using that show's ID.
3. In [Express](../server/src/app.js), `WHERE show_id = $1` supplies the ID separately from the SQL text. The API returns labels, prices and availability and leaves out customer details.
4. The browser groups the results by row. Two dark seats at 6 PM become green at 9 PM. No data was changed by clicking the time.

To see the relationship directly in a SQL editor connected to this database, run this read-only query.

```sql
SELECT m.title, sh.starts_at AT TIME ZONE 'Asia/Kolkata' AS local_time,
       sh.id AS show_id, a.seat_id, a.availability
FROM app.shows sh
JOIN app.movies m ON m.id = sh.movie_id
JOIN app.seat_availability a ON a.show_id = sh.id
WHERE m.title = 'Orbit Nine' AND a.row_label = 'A' AND a.seat_number = 1
ORDER BY sh.starts_at;
```

## 6. Verify what the database guarantees

Run `npm test`. The [tests](../server/tests/database.test.js) try to issue a duplicate ticket and assign a chair to the wrong screen. Each test passes when PostgreSQL refuses the write. The hold test changes the expiry in a temporary transaction, checks availability and rolls back. Tests never use your hosted database.

## 7. Connect Supabase when ready

The [local launcher](../server/src/db/local.js) runs PostgreSQL on loopback port 55432. Tests use 55433. Locally a [minimal auth.users table](../database/local/identity.sql) supplies a fictional ID to exercise foreign keys. This provides no sign-in functionality.

For a **new dedicated Supabase project**, stop the local dev server. Copy `server/.env.example` to `server/.env`, then set `DATABASE_URL` to the project's [PostgreSQL connection URI](https://supabase.com/docs/guides/database/connecting-to-postgres). Keep the connection string private and use a secure connection. Leave the `app` schema outside the exposed Data API schemas.

Run `npm run db:setup` once, then `npm run dev`. The [installer](../server/src/db/setup.js) uses Supabase's real `auth.users` table and skips **both** local fixtures. All seats start free there. Setup creates the initial schema and sample shows in a single transaction. It does not copy local data or automatically apply future schema revisions.
