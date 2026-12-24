# How a movie booking works

Follow **Orbit Nine at 9 PM IST**, seats **A1 and A2**, at ₹200 each. Assume both are free and the server gives the hold ID **42**. The IDs in these diagrams are examples. All payments and notifications are simulated.

[Startup](#1-startup) · [Database](#2-database) · [Search](#3-search) · [Seat map](#4-seat-map) · [Sign-in](#5-sign-in) · [Request checks](#6-request-checks) · [Hold](#7-hold) · [Race](#8-race-for-a1) · [Expiry](#9-expiry) · [Checkout](#10-checkout) · [Recovery](#11-my-bookings) · [Publisher](#12-outbox-publisher) · [Consumer](#13-notification-consumer)

## One booking from start to finish

The solid arrows follow the customer. The dotted arrows follow work that can continue after the customer receives a response.

```mermaid
flowchart TD
    Browse["React searches for Orbit Nine"] --> Select["Choose 9 PM and select A1 and A2"]
    Select --> Session{"Signed in?"}
    Session -->|No| Auth["Sign in with Supabase, then press Hold seats"]
    Session -->|Yes| Submit["POST /api/bookings"]
    Auth --> Submit
    Submit --> T1{"Can PostgreSQL hold both seats?"}
    T1 -->|No| Reload["Refresh the map and choose again"]
    T1 -->|Yes| Pending["Commit hold 42 and release locks"]
    Pending --> Decide{"What happens before the deadline?"}
    Decide -->|No action| Free["Seats become available"]
    Decide -->|Release or fail| Detach["Detach both chairs"] --> Free
    Decide -->|Confirm| T2{"Still own both seats in time?"}
    T2 -->|No| Conflict["409. Refresh the account and map"]
    T2 -->|Yes| Save["Commit payment, booking, two tickets and one event"]
    Save --> UI["Show both ticket IDs in My bookings"]
    Save -.-> Relay["Worker reads the outbox"]
    Relay -.-> Kafka["Publish BookingConfirmed to Kafka"]
    Kafka -.-> Notify["Consumer saves receipt and logs a mock notification"]
```

**Three different actions matter.** Selecting changes React state. Holding writes a temporary reservation to PostgreSQL. Confirming creates tickets. Every API call also goes through the [request checks](#6-request-checks).

## 1. Startup

```mermaid
flowchart TD
    Start{"How did you start the app?"}
    Start -->|Docker full stack| Image["Build React with Vite, install server dependencies and copy client/dist"]
    Image --> Config["Mount runtime settings and database certificate read-only"]
    Config --> Redis["Redis responds to PING"]
    Config --> Kafka["Kafka broker passes the topic list check"]
    Redis --> API["Express starts with shared counters"]
    Kafka --> Worker["Start notifications from the same Node image"]
    API --> Pool["Open a pg pool for Supabase PostgreSQL"]
    Worker --> Separate["Open a separate pg pool and check the outbox"]
    Pool --> Full["Express serves React and /api on host port 5173"]
    Start -->|Docker guest| Local["Create temporary PostgreSQL and seed sample rows"]
    Local --> Guest["Serve the guest preview on 5174"]
    Start -->|npm run dev| Dev["Start Express and Vite together"]
    Dev --> Choice{"DATABASE_URL set?"}
    Choice -->|Yes| Hosted["Connect to the configured database"]
    Choice -->|No| Embedded["Start embedded PostgreSQL on 55432 and run setup"]
    Hosted --> Vite["Vite on 5173 proxies /api to Express on 3000"]
    Embedded --> Vite
```

For a hosted database, run `npm run db:setup` before the first full startup. Each hosted pool allows five connections. The app can serve bookings while the worker is offline. With npm, Redis and the Kafka worker have separate start commands.

[Docker setup](docker.md) · [Compose](../compose.yaml) · [Guest Compose](../compose.preview.yaml) · [Server startup](../server/src/server.js) · [Connection pools](../server/src/db/pool.js)

## 2. Database

```mermaid
flowchart TD
    Check{"Does app.show_seats exist?"}
    Check -->|No| Fresh["Plan a fresh install. Local demos also need a fictional user"]
    Fresh --> Tables["Create the app schema and catalog and booking tables"]
    Tables --> Seed["Seed 3 movies, 2 screens and 48 chairs per screen"]
    Seed --> New["Add tomorrow's 6 shows in Asia/Kolkata"]
    Check -->|Yes| Existing{"Any future shows?"}
    Existing -->|No| New
    Existing -->|Yes| Outbox
    New --> Inventory["Create 288 show_seats for the 6 new shows"]
    Inventory --> Fixture{"Fresh local database?"}
    Fixture -->|Yes| Sample["Sell A1 and A2 only for the earlier Orbit Nine show"]
    Fixture -->|No| Outbox
    Sample --> Outbox["Ensure booking_outbox and its unpublished index exist"]
    Outbox --> Done["Commit the chosen SQL files together"]
```

Setup chooses files before `BEGIN`. Any error during the transaction rolls back the entire set. Existing bookings keep their original showtimes.

```mermaid
erDiagram
    movies ||--o{ shows : has
    screens ||--o{ shows : hosts
    screens ||--o{ seats : contains
    shows ||--o{ show_seats : offers
    seats ||--o{ show_seats : appears_in
    auth_users ||--o{ bookings : owns
    shows ||--o{ bookings : receives
    bookings o|--o{ show_seats : reserves
    bookings ||--o| payments : records
    bookings ||--o{ tickets : issues
    show_seats ||--o| tickets : identifies
    bookings ||--o| booking_outbox : emits
```

`auth_users` means Supabase’s `auth.users`. The other tables live under `app`. The same physical A1 can sell separately at 6 PM and 9 PM because `show_seats` uses the pair `(show_id, seat_id)`. The foreign keys also check that the screening and chair share a screen. The read-only view `seat_availability` computes the current seat status.

[Setup](../server/src/db/setup.js) · [Catalog schema](../database/migrations/001_catalog.sql) · [Booking schema and view](../database/migrations/002_booking.sql) · [Schedule and pricing](../database/schedule.sql) · [Outbox schema](../database/migrations/003_booking_outbox.sql)

## 3. Search

```mermaid
sequenceDiagram
    actor Fan
    participant UI as React
    participant API as Express
    participant DB as PostgreSQL
    UI->>API: GET /api/shows on first load
    API->>DB: Find upcoming screenings
    DB-->>API: Shows ordered by start time and ID
    API-->>UI: Display schedule
    Fan->>UI: Type orbit
    UI->>UI: Trim input and restart a 300 ms timer per edit
    UI->>UI: Abort the previous fetch when the query changes
    UI->>API: GET /api/shows?title=orbit
    alt Repeated title, NUL character or over 100 characters
        API-->>UI: 400 and error text
    else Valid title
        API->>API: Escape literal !, % and _ in the input
        API->>DB: Join shows, movies and screens with ILIKE $1
        DB-->>API: Future shows matching %orbit%
        API-->>UI: 200 with an array
        UI->>UI: Group by movie, language, cinema and day in IST
    end
```

An empty search loads the full schedule. An empty response offers a way to clear the search. A failed request offers **Try again**. React keeps the selected show if it still appears, or opens the first match.

[Search and fetch](../client/src/App.jsx) · [Catalog routes](../server/src/modules/catalog/routes.js) · [SQL](../server/src/modules/catalog/queries.js)

## 4. Seat map

```mermaid
flowchart TD
    Pick["Choose the 9 PM show"] --> Details["GET /api/shows/:id"]
    Details --> Valid{"Positive 32-bit ID?"}
    Valid -->|No| Bad["400 invalid ID"]
    Valid -->|Yes| Future{"Show exists and starts later?"}
    Future -->|No| Missing["404 unavailable"]
    Future -->|Yes| Read["Read synopsis, screen, time, language and seat_availability"]
    Read --> Map["Group by row. Disable HELD and BOOKED chairs"]
    Map --> Toggle["Select or unselect AVAILABLE chairs in React"]
    Toggle --> Total["A1 and A2 cost 40000 paise together"]
    Total --> Hold["Sign in if needed, then request a hold"]
    Map --> Timer["Every 15 s, on tab return or after a booking change"]
    Timer --> Poll{"Visible and no fetch in progress?"}
    Poll -->|No| Timer
    Poll -->|Yes| Get["GET /api/shows/:id/seats"]
    Get -->|Error| Stale["Keep the last map and show a warning"] --> Timer
    Get -->|Success| Check{"All selected chairs still free?"}
    Check -->|Yes| Map
    Check -->|No| Clear["Clear the selection when idle"] --> Map
```

Switching shows cancels the old request and timer. The seats-only endpoint reads inventory and returns 404 for zero rows. A later hold always checks the show start time again.

[Picker and polling](../client/src/SeatPicker.jsx) · [Details](../server/src/modules/catalog/routes.js)

## 5. Sign-in

```mermaid
sequenceDiagram
    participant UI as React
    participant API as Express
    participant Auth as Supabase Auth
    UI->>API: GET /api/auth/config
    alt Missing settings or request failure
        API-->>UI: Null config or error, browsing stays available
    else Configured
        API-->>UI: Project URL and publishable key
        UI->>Auth: Create client and listen for session changes
        Auth-->>UI: Restore session if one exists
        opt User needs a new session
            UI->>Auth: signUp or signInWithPassword
            alt Auth error
                Auth-->>UI: Show error and allow retry
            else Confirmation required
                Auth-->>UI: Ask user to check email if no session yet
            else Signed in
                Auth-->>UI: Session with access token
            end
        end
        UI->>UI: BookingProvider stores the current access token
        UI->>API: Private request with Bearer token
        API->>Auth: getUser with that token
        Auth-->>API: Verified user or error
        opt Sign out
            UI->>Auth: signOut with local scope
            Auth-->>UI: SIGNED_OUT clears token and closes account
        end
    end
```

The browser sends the password directly to Supabase. The sign-up form requires eight characters. The SDK refreshes sessions. After signing in from the seat picker, press **Hold seats** to submit the selection.

[Browser client](../client/src/supabase.js) · [Account dialog](../client/src/Account.jsx) · [Server verification](../server/src/auth.js)

## 6. Request checks

```mermaid
flowchart TD
    Enter["Request under /api"] --> IP{"Within 120 requests per IP per minute?"}
    IP -->|No| Reject["429 with Retry-After and retryAfterSeconds"]
    IP -->|Yes| Public{"Public route?"}
    Public -->|Config or catalog| Handler["Run the matching handler"]
    Public -->|Account or booking| Token{"Bearer token present?"}
    Token -->|No| Deny["401 sign in again"]
    Token -->|Yes| Verify{"Supabase getUser result?"}
    Verify -->|Invalid or anonymous| Deny
    Verify -->|Auth unavailable| Offline["503 try later"]
    Verify -->|Verified| Write{"Booking POST or DELETE?"}
    Write -->|No| Read["Owner-scoped read"]
    Write -->|Yes| User{"Within 20 writes per user per minute?"}
    User -->|No| Reject
    User -->|Yes| Parse{"Valid JSON up to 16 KB and valid parameters?"}
    Parse -->|No| Error["400 invalid data or 413 too large"]
    Parse -->|Yes| Handler
    IP -->|Counter failure| Offline
    User -->|Counter failure| Offline
```

Redis shares counters between servers. With no `REDIS_URL`, counters live in each Express process. If configured Redis fails during a check, that request stops. The second limit keys off the verified user ID, so it survives a token refresh. A malformed write still counts against the limit.

[Route order](../server/src/app.js) · [Rate limits](../server/src/middleware/rateLimit.js) · [Redis](../server/src/middleware/redis.js) · [Request validation](../server/src/modules/bookings/routes.js)

## 7. Hold

```mermaid
flowchart TD
    Send["POST /api/bookings with showId and seatIds"] --> Validate{"Positive IDs and a nonempty list without duplicates?"}
    Validate -->|No| Invalid["400 before opening a transaction"]
    Validate -->|Yes| Begin["Borrow one pool client. BEGIN at READ COMMITTED"]
    Begin --> Lock["Filter show_seats by show and requested IDs. ORDER BY seat_id FOR UPDATE"]
    Lock --> Count{"Every requested row found?"}
    Count -->|No| Missing["ROLLBACK and 400"]
    Count -->|Yes| Check{"Fresh query finds every chair AVAILABLE?"}
    Check -->|No| Conflict["ROLLBACK and 409"]
    Check -->|Yes| Sum["Add the locked prices on the server"]
    Sum --> Insert{"Insert PENDING for a future show?"}
    Insert -->|No| Conflict
    Insert -->|Yes| Assign["Set booking_id to 42 on A1 and A2"]
    Assign --> Read["Read the booking with server_time and expires_at"]
    Read --> Commit["COMMIT, release the client and return 201"]
    Commit --> Account["Refresh map and open My account for the same session"]
```

The request supplies seat IDs. The server gets the owner from the verified token and the total from PostgreSQL. One unavailable chair rejects the whole group. SQL exceptions roll back, and `finally` returns the client to the pool. The picker clears the selection and refreshes after success or failure.

[holdSeats](../server/src/modules/bookings/service.js) · [Transaction helper](../server/src/db/transaction.js) · [Picker](../client/src/SeatPicker.jsx)

## 8. Race for A1

```mermaid
sequenceDiagram
    participant A as Alice request
    participant DB as PostgreSQL
    participant B as Bob request
    Note over A,B: Both browsers saw A1 free for the same show
    A->>DB: BEGIN and lock A1 FOR UPDATE
    DB-->>A: Row locked
    B->>DB: BEGIN and request the same row
    Note over DB,B: Bob waits while Alice holds the row lock
    alt Alice commits
        A->>DB: Check A1, write PENDING and assign A1
        A->>DB: COMMIT
        DB-->>A: Commit succeeds, then Express returns 201
        DB-->>B: Row lock acquired
        B->>DB: New statement reads seat_availability
        DB-->>B: HELD
        B->>DB: ROLLBACK
        Note over B: Express returns 409 and React refreshes
    else Alice rolls back
        A->>DB: ROLLBACK
        DB-->>B: Row lock acquired
        B->>DB: Recheck availability and hold if still free
    end
```

The second SQL statement matters. At `READ COMMITTED` it sees changes committed while the request waited. Sorting IDs gives overlapping requests the same lock order. A unique ticket constraint also prevents two tickets for the same show and chair.

[Concurrency tests](../server/tests/booking.test.js) · [Lock queries](../server/src/modules/bookings/service.js)

## 9. Expiry

```mermaid
stateDiagram-v2
    [*] --> AVAILABLE
    AVAILABLE --> HELD : First transaction commits
    HELD --> BOOKED : Mock payment succeeds in time
    HELD --> AVAILABLE : Owner releases
    HELD --> AVAILABLE : Mock payment fails
    HELD --> AVAILABLE : Database deadline passes
    BOOKED --> [*]
```

These are **seat states**. A booking stores `PENDING`, `CONFIRMED` or `FAILED`. The API derives `EXPIRED` from a pending booking whose deadline has passed.

| Time in an example | What happens |
| --- | --- |
| 8:40 PM | Hold 42 commits. Its deadline is the earlier of 8:45 PM and the 9 PM show start. The database releases its locks. |
| 8:41 PM | React checks the remaining time every 500 ms using the server’s original time and a local elapsed-time clock. No database transaction stays open. |
| 8:45 PM | Even if the browser closed, the next SQL read evaluates `expires_at > statement_timestamp()` as false. The chairs are available again. |
| 8:46 PM | Another customer can lock and reassign the chairs. A late confirmation for 42 gets 409. The new booking stays intact. |

If the hold starts at 8:58 PM, it ends by 9 PM. Once the movie starts, the API rejects new holds.

[Countdown](../client/src/booking.jsx) · [Availability view](../database/migrations/002_booking.sql) · [Owner lookup and deadline check](../server/src/modules/bookings/service.js)

## 10. Checkout

```mermaid
flowchart TD
    Action["Confirm, simulate failure or release"] --> API["POST /api/bookings/:id/mock-payment or DELETE /api/bookings/:id/hold"]
    API --> Start["Validate action. BEGIN a new transaction"]
    Start --> Owner{"Lock booking by ID and verified owner. Found?"}
    Owner -->|No| Missing["ROLLBACK and 404"]
    Owner -->|Yes| Status{"Stored status PENDING?"}
    Status -->|No| Replay["Return existing result with 200. No new payment"]
    Status -->|Yes| Lock["Lock assigned show_seats in seat ID order"]
    Lock --> Valid{"Before deadline and show start, with all seats still assigned?"}
    Valid -->|No| Late["ROLLBACK and 409"]
    Valid -->|Yes| Choice{"Release or pay?"}
    Choice -->|Release| Release["Set expires_at to now. Skip payment"]
    Release --> Clear["Clear booking_id from assigned chairs"]
    Choice -->|Pay| Pay["Insert amount and outcome into payments"]
    Pay -->|FAILURE| Fail["Mark booking FAILED"] --> Clear
    Pay -->|SUCCESS| Confirm["Mark booking CONFIRMED"]
    Confirm --> Issue["Insert one ticket for each chair"]
    Issue --> Event["Insert one booking_outbox row with an event UUID"]
    Clear --> Result["Read owner result and COMMIT"]
    Event --> Result
    Result --> Response["Return 200 and refresh account and map"]
```

A double click waits on the booking row. After a committed success or failure, a repeat returns the saved result. A release leaves the stored booking pending with an expired deadline, so a later checkout gets 409. If ticket or outbox insertion fails, PostgreSQL rolls back the entire checkout. The original hold can still be used until its deadline.

[Client actions](../client/src/booking.jsx) · [Endpoints](../server/src/modules/bookings/routes.js) · [finishBooking](../server/src/modules/bookings/service.js)

## 11. My bookings

```mermaid
sequenceDiagram
    participant UI as Account dialog
    participant API as Express
    participant DB as PostgreSQL
    Note over UI: Open with a token, retry or refresh after changes
    par Profile
        UI->>API: GET /api/me
        API->>DB: Count this user's CONFIRMED bookings
        API-->>UI: Verified ID, email and count
    and Booking list
        UI->>API: GET /api/me/bookings
        API->>DB: Confirmed bookings and active holds, newest first
        DB-->>API: Show details, current chairs and ticket IDs
        API-->>UI: Booking records and server timestamps
    end
    UI->>UI: Promise.all combines results for the matching session
    alt Active hold
        UI->>UI: Render timer, confirm, failure and release controls
    else Confirmed booking
        UI->>UI: Render the movie, venue, seats, price and ticket IDs
    end
```

If a network response gets lost, reopen **My account** to see what committed. Closing the dialog clears the profile on screen and leaves the hold intact. The separate `GET /api/bookings/:id` endpoint can also return an expired or failed booking to its owner. Other users get 404.

[Account requests](../client/src/Account.jsx) · [Booking list](../client/src/booking.jsx) · [Owner queries](../server/src/modules/bookings/service.js)

## 12. Outbox publisher

```mermaid
sequenceDiagram
    participant API as Checkout
    participant DB as PostgreSQL
    participant Relay as Publisher
    participant K as Kafka
    API->>DB: Save tickets and booking_outbox in one transaction
    DB-->>API: COMMIT
    Note over API: Return confirmation without waiting for Kafka
    loop While the worker is running
        Relay->>DB: Select up to 20 rows where published_at is null
        DB-->>Relay: Booking IDs and event UUIDs, oldest first
        opt At least one row
            Relay->>K: Send BookingConfirmed keyed by booking ID
            alt Broker acknowledges the batch
                K-->>Relay: Acknowledged
                Relay->>DB: Set published_at for those event UUIDs
            else Send fails or acknowledgement is lost
                Note over Relay: Leave rows pending for retry
            end
        end
        Relay->>Relay: Wait 2 seconds after the attempt
    end
```

The worker checks the outbox, creates the topic if missing, then runs the publisher and consumer concurrently. The default topic is `bookmyshow.booking-confirmed.v1` with one partition and one replica. The database query finishes before the network send. A retry reuses the event ID even if Kafka gives it a new offset.

**Why both?** The outbox preserves the work alongside the purchase. Kafka lets subscribers track their own positions and replay retained messages. A single worker could process this demo’s notification directly from the outbox. This project includes Kafka to practice publication, consumer groups and duplicate delivery.

[Worker loops](../server/src/notifications/worker.js) · [Publisher](../server/src/notifications/producer.js) · [Topic](../server/src/notifications/kafka.js)

## 13. Notification consumer

```mermaid
flowchart TD
    Start["Subscribe as the notifications group"] --> Resume["Resume committed offset or start at earliest retained record"]
    Resume --> Wait["Read the next message with automatic commits disabled"]
    Wait --> Valid{"Valid JSON, type, UUID, booking ID and matching key?"}
    Valid -->|No| Bad["Log warning and skip malformed event"]
    Valid -->|Yes| Update["Match both IDs and a confirmed booking. Set notified_at only if null"]
    Update -->|Database error| Retry["No offset commit. Close the consumer and retry after 2 s"]
    Retry --> Start
    Update -->|One row changed| Print["Print mock confirmation for booking 42 and two tickets"]
    Update -->|Duplicate or no match| Skip["Skip printing"]
    Print --> Offset["Commit the next Kafka offset"]
    Bad --> Offset
    Skip --> Offset
    Offset -->|Success| Wait
    Offset -->|Interrupted| Retry
```

`published_at` records a broker acknowledgement. `notified_at` records the consumer’s receipt. The Kafka offset records how far the group has read. These updates happen independently.

If the process crashes after saving the receipt but before printing, the log line can be lost. A replay skips that receipt. The demo writes to the worker console only. On shutdown the worker stops its loops and closes the stream, consumer, producer and database pool.

[Consumer](../server/src/notifications/consumer.js) · [Duplicate-delivery tests](../server/tests/kafka.integration.js) · [Kafka walkthrough](kafka.md)

[Back to the booking overview](#one-booking-from-start-to-finish)
