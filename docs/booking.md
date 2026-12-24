# Lesson 4 · Select seats and reserve them safely

Run `npm run dev` and open [Showtime](http://127.0.0.1:5173/). Choose two green seats, then press **Sign in to hold** if you are a guest. After signing in, press **Hold seats**. Open **My account** to see the reservation, remaining time and demo confirmation button. All payments are simulated.

## 1. Selecting a seat changes React state

In [SeatPicker.jsx](../client/src/SeatPicker.jsx), clicking A1 adds its ID to an array. Clicking again removes it. React adds the selected colour and calculates a preview total. Selection is local to this browser. Another customer can select A1 at the same time.

The browser periodically fetches the visible seat map and refreshes after booking changes. These updates help the display stay useful. They cannot guarantee a reservation. Only the booking transaction can decide which user gets A1.

## 2. Ask the server to create a hold

React sends a bearer access token and this JSON to `POST /api/bookings`.

```json
{
  "showId": 3,
  "seatIds": [11, 12]
}
```

The [router](../server/src/modules/bookings/routes.js) verifies the Supabase user and validates integer IDs, a nonempty selection and no duplicate seats. The service checks that every seat belongs to this show. It reads prices from PostgreSQL and calculates the authoritative amount. A supplied user ID or total has no effect.

## 3. Understand the race condition

Imagine these requests arrive close together.

```text
Alice reads A1 as available
Bob reads A1 as available
Alice reserves A1
Bob tries to reserve A1
```

Reading availability before writing is insufficient on its own. Both customers may read the same earlier state. We must coordinate their writes to the same inventory row.

## 4. Lock the rows in a short transaction

[transaction.js](../server/src/db/transaction.js) checks out one connection from the pool, starts a transaction and passes that connection through the whole operation. It commits on success, rolls back on error and releases the connection in either case. All statements must use [the same pg client](https://node-postgres.com/features/transactions).

The [booking service](../server/src/modules/bookings/service.js) locks the selected show-seat rows.

```sql
SELECT seat_id, price_paise
FROM app.show_seats
WHERE show_id = $1 AND seat_id = ANY($2::int[])
ORDER BY seat_id
FOR UPDATE;
```

The pair `(show_id, seat_id)` identifies the inventory. Alice's transaction locks A1 for one show. A competing write to that row waits for her transaction to finish. Ordinary readers can still display the seat map. PostgreSQL describes these rules in its [row-lock documentation](https://www.postgresql.org/docs/current/explicit-locking.html).

```mermaid
sequenceDiagram
    participant A as Alice
    participant DB as PostgreSQL
    participant B as Bob
    A->>DB: Lock A1 for this show
    DB-->>A: Lock acquired
    B->>DB: Lock the same A1
    Note over B,DB: Bob waits
    A->>DB: Check availability, create hold, assign A1
    A->>DB: Commit
    DB-->>A: Hold created
    DB-->>B: Lock acquired after Alice commits
    B->>DB: Check availability again
    DB-->>B: A1 is held
    B->>DB: Roll back
    Note over B: HTTP 409, choose again
```

We explicitly use **READ COMMITTED** isolation. Each new SQL statement sees committed data as of that statement's start. The availability query is a fresh statement after the locks are acquired, so it can see a hold committed while we waited. See PostgreSQL's [isolation explanation](https://www.postgresql.org/docs/current/transaction-iso.html).

## 5. Reserve the entire selection or none

Once the locks are acquired, the service checks every requested seat. If A2 is already held, a request for A1 and A2 fails together. The transaction leaves A1 available.

If all seats are free, the service creates a PENDING booking, sets its deadline to the earlier of five minutes from now and the show start, and assigns the selected rows to it. COMMIT makes those writes visible together.

This gives you a practical example of the ACID properties.

| Property | What you can observe here |
| --- | --- |
| Atomicity | All selected seats are assigned or the transaction rolls back. |
| Consistency | Foreign keys and uniqueness constraints keep references and tickets valid. |
| Isolation | Competing reservations coordinate through row locks. |
| Durability | A committed hold remains in PostgreSQL after the browser reloads. |

## 6. Keep the hold and the lock separate

The database row lock ends at commit. The five-minute hold is a booking with an `expires_at` value saved in PostgreSQL. Checkout can take several minutes without keeping a connection locked.

The existing availability view considers an expired pending booking free. It requires no timer to run at the exact expiry second. A later customer may reassign that seat while the old booking remains as an expired record.

React displays a countdown using the remaining time reported by PostgreSQL. The display is approximate because requests take time to travel. The database deadline determines whether confirmation is allowed.

## 7. Finish the demo booking

I included a small confirmation step so you can exercise the entire lifecycle. **Confirm booking** sends a simulated success. **Simulate failure** records a failed demo payment and releases the seats. **Release seats** ends the hold without recording a payment.

For confirmation, the service locks the owner's booking row and then its assigned seats in seat-ID order. After waiting for locks it checks the expiry, showtime and original seat count again. A hold that expired or lost seats cannot confirm. On success, payment insertion, booking confirmation and one ticket per seat commit together.

The same transaction records a single `BookingConfirmed` event in the outbox. A [background worker](kafka.md) publishes it to Kafka after commit. Express can return the tickets while Kafka is offline.

Repeated confirmation requests lock the same booking. Once it has finished, later requests return the saved result. They cannot create another payment, ticket or event.

Sorting seat locks consistently also helps avoid a deadlock. With inconsistent ordering, Alice might hold A1 and wait for A2 while Bob holds A2 and waits for A1. Visiting seat IDs in the same order avoids that cycle for these booking operations. Future features must preserve this locking discipline.

## 8. Recover after a reload

**My account** loads the current user's active holds and confirmed tickets from `GET /api/me/bookings`. The list can recover a hold even if the browser lost the creation response. You can also retrieve a single booking through `GET /api/bookings/:id`. Another user's ID returns 404.

If holding seats reports a connection error, open My account before trying again. A transaction may have committed even if its response did not reach the browser. A retry on the same actively held seats gets 409, and the original hold remains available in the account view. Expired and failed holds are omitted from this list.

## 9. Verify the difficult cases

Run `npm test`. The [booking tests](../server/tests/booking.test.js) use an independent local PostgreSQL instance and simulated identities. The database operations and HTTP routes are real.

- Two connections wait behind a third connection's seat lock. After release, exactly one hold succeeds.
- Overlapping seat groups with opposite input order produce one complete reservation.
- Another user's booking cannot be read, paid or released.
- An expired owner cannot reclaim a seat assigned to someone else.
- Confirmation fails if the hold expires while it waits for a seat lock.
- An intentional ticket-write error rolls back payment insertion and confirmation together.
- Concurrent confirmation clicks produce one payment and one ticket per seat.

These tests establish the specific behaviours above. They are a starting point for learning and do not measure production capacity.
