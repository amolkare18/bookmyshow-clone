# Lesson 7 · Send a booking confirmation with Kafka

When you confirm two seats, you get two tickets and one mock notification. Checkout can finish while Kafka is offline. A separate Node process handles delivery.

```mermaid
sequenceDiagram
    participant UI as React
    participant API as Express
    participant DB as PostgreSQL
    participant P as Producer
    participant K as Kafka
    participant C as Notification consumer
    UI->>API: Confirm booking
    API->>DB: Commit payment, booking, tickets and outbox row together
    API-->>UI: Return tickets
    P->>DB: Read unpublished events
    P->>K: Send BookingConfirmed
    par Acknowledge publication
        K-->>P: Acknowledge
        P->>DB: Set published_at
    and Process delivery
        K->>C: Deliver event
        C->>DB: Set notified_at if still empty
        C-->>C: Print one mock confirmation for a new receipt
        C->>K: Commit the offset
    end
```

## Run it in VS Code

Use Node 22.22+ and run commands from the project root. For a fresh checkout run `npm ci`. Install [Apache Kafka](https://kafka.apache.org/quickstart/) once with `brew install kafka` on macOS. If upgrading a hosted Phase 1 database, run `npm run db:setup` once to add the outbox.

| Terminal | Command | What to look for |
| --- | --- | --- |
| 1 | `npm run kafka` | Wait for **Kafka Server started**. |
| 2 | `npm run dev` | Open [the app](http://127.0.0.1:5173/). |
| 3 | `npm run notifications` | Wait for **Listening for booking confirmations**. |

Sign in, hold seats and choose **Confirm booking**. Terminal 3 prints a message like `[Mock notification] Booking #42 confirmed. Tickets: 2.` No email or SMS is sent. Redis is independent of this lesson. Start it too if you configured `REDIS_URL`.

**Without Supabase**, run `npm run test:kafka` with terminal 1 running. The [integration test](../server/tests/kafka.integration.js) creates a booking in a temporary database, sends the same event twice on a unique test topic and restarts the consumer between deliveries. Expect one printed notification. It uses no hosted records.

## Follow booking 42

1. **Save the work.** The [booking service](../server/src/modules/bookings/service.js) inserts one [outbox row](../database/migrations/003_booking_outbox.sql) inside the payment transaction. This is the transactional outbox pattern. A rollback removes the event along with the tickets. A crash just after commit leaves the event ready to publish.
2. **Publish.** Every two seconds, the [producer](../server/src/notifications/producer.js) reads up to 20 pending rows. It sends each event with the booking ID as its key and marks the rows published only after Kafka acknowledges the batch. No payment details, tokens, emails or user IDs travel in the event.

   ```json
   {"type":"BookingConfirmed","eventId":"3fc0be38-9ef7-48a6-bda4-3c54dd69a087","bookingId":42}
   ```

3. **Store.** The broker is the Kafka server. The topic `bookmyshow.booking-confirmed.v1` is a named stream of events. This demo uses one partition, an ordered log. Each record has a position called an offset.
4. **Consume.** The [consumer](../server/src/notifications/consumer.js) checks both IDs against the confirmed booking and records its receipt with `WHERE notified_at IS NULL`. Only the first matching update returns a row to print. This is idempotency. If the producer loses an acknowledgement and retries, two Kafka records can represent the same booking.
5. **Remember progress.** After handling the record, the consumer commits its offset so its group can resume after a restart. A database error leaves the record uncommitted. Malformed records are logged and skipped so later bookings can proceed.

## Try an outage

With all three processes running, stop terminal 1 with Ctrl+C and confirm a new booking. The tickets still appear. Run this read-only query in the Supabase SQL editor.

```sql
SELECT booking_id, created_at, published_at, notified_at
FROM app.booking_outbox
ORDER BY created_at DESC LIMIT 5;
```

Both timestamps start empty. Restart Kafka with `npm run kafka` and repeat the query after the worker reconnects. The producer and consumer update their timestamps independently, so either can appear first.

## Demo limits

- Run one [worker](../server/src/notifications/worker.js) per database. It runs the producer and consumer concurrently. Start Kafka first. If you switch databases on the same broker, choose a different `KAFKA_TOPIC` in `server/.env` for each database.
- The [launcher](../server/scripts/kafka.sh) uses one broker on loopback and reuses `server/.local/kafka/`. A single broker has no replica on another machine. A published event is available only while Kafka retains it.
- The receipt is durable. A crash between recording it and printing could lose the console line. Real email would need a provider with its own duplicate protection.
- Use Ctrl+C in terminals 3, 2 and 1 when done. The worker polls the database only while running. Confirmations made before installing the outbox are never backfilled.
