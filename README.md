# Movie ticket booking app

**College project · React + Node.js + PostgreSQL · $0 local demo**

Guests can [search by title and view show details](docs/catalog.md), prices and seat maps. With [Supabase configured](docs/authentication.md), signed-in users can [hold seats and confirm a demo booking](docs/booking.md). My account shows active holds, countdowns and confirmed tickets. All payments are simulated.

**[Follow a booking from search to notification](docs/flow.md)**. The diagrams trace two customers racing for A1, the five-minute hold, checkout, ticket creation and Kafka retries. Each section links to the code that handles it.

## Deploy on Vercel

[Follow the Vercel setup guide](docs/vercel.md) to run the root Dockerfile as a single HTTP service. React and Express share a URL. Supabase hosts the database and Auth. The optional Kafka worker stays separate.

## Run with Docker

Open Docker Desktop and run the command for your setup in the project root. Docker builds the React and Node.js code, so these commands also work without a host npm installation.

| Setup | Start | Open |
| --- | --- | --- |
| Fresh clone, no credentials | `docker compose -f compose.preview.yaml up --build -d` | [Guest preview](http://127.0.0.1:5174/) with disposable PostgreSQL |
| Existing Supabase project with `server/.env` and database certificate | `docker compose up --build -d` | [Full app](http://127.0.0.1:5173/) with Redis, Kafka and notifications |

See [Lesson 8 · Docker](docs/docker.md) for first-time setup, status checks, logs and shutdown. Stop the npm dev server before starting the full stack on port 5173.

## Run with npm

Use Node.js 22.22+ and npm. In the project root, run these commands.

```sh
npm ci
npm run dev
```

Open [the app](http://127.0.0.1:5173/) once the terminal prints “Movie API ready”. With no configuration it runs a local guest preview. Select **Orbit Nine** at **6 PM**, then **9 PM**. The local fixture books A1 and A2 only for the earlier show. A fresh hosted project starts with all seats available.

To try booking, select green seats and sign in. Press **Hold seats**, then review the countdown in **My account**. Choose **Confirm booking**, **Simulate failure** or **Release seats**. Reloading preserves active holds in the account view.

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts Express and Vite. With no database URL it also starts and initializes local PostgreSQL. Stop with Ctrl+C. |
| `npm run db:setup` | Installs the schema, adds the booking outbox to older databases and prints table counts. Stop the dev server before running this separately. |
| `npm test` | Runs integration tests in a separate temporary PostgreSQL instance. |
| `npm run redis` | Starts an optional, temporary Redis on loopback port 6380. Requires a local Redis installation. |
| `npm run test:redis` | Tests two Express servers against that running Redis. See [Lesson 6](docs/redis.md). |
| `npm run kafka` | Starts a local Kafka broker on port 9092. Requires Kafka 4 on your PATH. |
| `npm run notifications` | Starts the producer and one mock notification consumer in a separate Node process. See [Lesson 7](docs/kafka.md). |
| `npm run test:kafka` | Tests duplicate delivery against the running broker and temporary PostgreSQL. |
| `npm run build` | Builds the React app into `client/dist/`. |

Local data stays in the ignored `server/.local/` directory. To use hosted Auth and PostgreSQL, follow [Lesson 2](docs/authentication.md) and run `npm run db:setup` before starting the server.

**Upgrading an existing Supabase database?** Run `npm run db:setup` once before confirming new bookings. The API writes an [outbox row](database/migrations/003_booking_outbox.sql) for each new confirmation even when Kafka is offline. Existing tickets stay unchanged. To print mock notifications, follow [the Kafka walkthrough](docs/kafka.md).

**No upcoming shows?** The demo covers one day. Once the last show starts, run `npm run db:setup` to add a fresh schedule for tomorrow in India. Existing bookings stay attached to their original shows. Local guest mode also checks for an expired schedule at startup.

**[Step-by-step walkthrough and database diagram](docs/phase-1.md)** · [Catalog SQL](database/migrations/001_catalog.sql) · [Booking SQL](database/migrations/002_booking.sql) · [Tests](server/tests/database.test.js)

## Project plan

The main design question is simple to demonstrate. If two people click **Book A1** at the same time, how does only one person get the ticket?

Build one React app, one Express API and one PostgreSQL database. Keep your services as modules in the API. This design is called a **modular monolith**. Each module has a clear job, and booking and payment can share a database transaction.

## What to build

| User action | What the app does |
| --- | --- |
| Sign up, sign in or sign out | Use email and password with Supabase Auth. |
| Search by movie title | Return matching movies with upcoming showtimes. Allow guests to browse. |
| Open a show | Display synopsis, duration, language, cinema, screen, start time, prices and seat map. |
| Reserve seats | Require sign-in. Hold the entire selection for five minutes or reject it together. |
| Try a payment | Offer **Simulate success** and **Simulate failure**. Never collect payment details. |
| View tickets | Show a confirmation and a **My bookings** page with the user's confirmed tickets. |

Suggested demo scope is one city, a few movies, two screens and several upcoming shows. Seed these with SQL. Leave admin tools, refunds and seat changes for another project milestone.

## Architecture

```text
React (Vite)
  ├── Sign up / sign in ──────────────> Supabase Auth
  │                                     returns a JWT
  └── HTTP requests ──────────────────> Node.js + Express
      Bearer JWT for private routes       │
                                          ├── Rate limit and validate inputs
                                          ├── Verify JWT on private routes
                                          └── Route to a module
                                               ├── Catalog and search
                                               ├── Bookings and tickets
                                               └── Mock payments
                                                       │
                                           Shared pg connection pool
                                                       │
                                               Supabase PostgreSQL
```

All three modules use the pool. Express routes handle the service routing in your sketch. Supabase Auth handles user accounts and applies its own [auth rate limits](https://supabase.com/docs/guides/auth/rate-limits).

## Technology choices

| Layer | Use | Reason |
| --- | --- | --- |
| Frontend | React, Vite, React Router, JavaScript, CSS | Use React state for the selected seats and browser fetch for API calls. |
| Backend | Node.js, Express, express-rate-limit | JSON endpoints, input validation and per-process rate limits by default. |
| Shared counters | Optional Redis, @redis/client, rate-limit-redis | Enforce the same allowance across Express instances. |
| Authentication | Supabase Auth, @supabase/supabase-js | The SDK manages the browser session. Express verifies the JWT. |
| Database | Supabase PostgreSQL, node-postgres (`pg`), SQL files | Learn joins, constraints, transactions and row locks directly. |
| Search | PostgreSQL `ILIKE` | Case-insensitive partial title matching. Add a [trigram index](https://www.postgresql.org/docs/current/pgtrgm.html) if queries get slow. |
| Payment and notification | Simulated payment, on-screen tickets, optional Apache Kafka worker | Print a mock notification in the terminal without an email or SMS account. |
| Tests | Node test runner, Supertest, test database | Exercise the actual API and PostgreSQL concurrency behavior. |

### Keep the demo free

Run Vite and Express on your laptop. Use one [Supabase Free project](https://supabase.com/pricing) for Auth and PostgreSQL. At the time of planning, Free includes 500 MB of database space and 50,000 monthly active users. Projects can pause after a week of inactivity. Open the project and test it before presenting. Keep sample posters local.

The [built-in mail service](https://supabase.com/docs/guides/auth/auth-smtp) only delivers to project team addresses and [limits sends](https://supabase.com/docs/guides/auth/rate-limits) to two per hour. For a private classroom demo with fake accounts, disable [Confirm Email](https://supabase.com/docs/guides/auth/general-configuration) in the demo project. This allows unverified email addresses. Use verified email for a public launch.

### Access rules

- React gets the Supabase URL and publishable key. Keep the database connection string in the server's ignored `.env` file. Use the [session pooler](https://supabase.com/docs/guides/database/connecting-to-postgres) if you need IPv4.
- Express verifies the access token with [supabase.auth.getUser(token)](https://supabase.com/docs/reference/javascript/auth-getuser). The returned user ID scopes the account query.
- Keep `app` private and outside the [Data API's exposed schemas](https://supabase.com/docs/guides/api/securing-your-api). The browser only needs the Supabase Auth endpoints and Express.
- Use parameterized SQL. Read prices from the database. Only accept a show ID, selected seat IDs and, on the demo payment route, a simulated outcome.

## Proposed project directory

```text
bookmyshow-clone/
├── client/
│   ├── public/posters/
│   ├── src/
│   │   ├── pages/           Home, Auth, ShowDetails, Checkout, MyBookings
│   │   ├── components/      MovieCard, SeatMap, HoldTimer, Ticket
│   │   ├── lib/             api.js, supabase.js
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── .env.example
│   └── package.json
├── server/
│   ├── src/
│   │   ├── db/              pool.js, transaction.js
│   │   ├── middleware/      requireUser.js, rateLimit.js, errors.js
│   │   ├── notifications/   Kafka producer, consumer and worker
│   │   ├── modules/
│   │   │   ├── catalog/     routes.js, queries.js
│   │   │   ├── bookings/    routes.js, service.js, queries.js
│   │   │   └── payments/    routes.js, mockGateway.js
│   │   ├── app.js           Configure Express for tests and normal use
│   │   └── server.js        Start listening on a port
│   ├── tests/               catalog.test.js, booking.test.js, payment.test.js
│   ├── .env.example
│   └── package.json
├── database/
│   ├── migrations/          001_catalog.sql, 002_booking.sql, 003_booking_outbox.sql
│   ├── seed.sql             Movies, screens and chairs
│   └── schedule.sql         Screenings and seat inventory
├── .gitignore
└── README.md
```

Start with the catalog files. Create the other folders as you reach each feature. Let the booking service own all seat changes, including the final step called by the payment route.

## Data model

A **movie** is the title people search for. A **show** is one screening of that movie at a time and place. A **seat** is a physical chair. A **show seat** records who has reserved that chair for one screening. A1 can be sold for 6 PM and still be free for 9 PM.

| Table | Main columns and rules |
| --- | --- |
| `auth.users` | Supabase manages the account and user ID. |
| `movies` | `id, title, synopsis, duration_minutes, poster_path` |
| `screens` | `id, cinema_name, screen_name`. Keep cinema details here for one city. |
| `seats` | `id, screen_id, row_label, seat_number`. Unique position per screen. |
| `shows` | `id, movie_id, screen_id, starts_at, language` |
| `show_seats` | `show_id, seat_id, screen_id, price_paise, booking_id`. Primary key `(show_id, seat_id)`. Both the seat and the show must use the same screen. |
| `bookings` | `id, user_id, show_id, seat_count, total_paise, status, expires_at, created_at`. Store PENDING, CONFIRMED or FAILED. |
| `payments` | `id, booking_id, amount_paise, outcome, created_at`. Unique booking ID for one mock attempt per booking. |
| `tickets` | `id, booking_id, show_id, seat_id`. Unique `(show_id, seat_id)` prevents duplicate ticket issuance. |
| `booking_outbox` | One event per confirmed booking. `published_at` records Kafka acknowledgement and `notified_at` records consumer processing. |

Create foreign keys for references. For each show, pre-create one inventory row per seat from that show's screen. Use integer paise for money and `timestamptz` for times. For the demo use fixed show prices after seeding.

**Availability comes from the linked booking.** An unassigned seat, a failed booking or a pending booking past its deadline means available. An unexpired pending booking means held. A confirmed booking means sold. Return expired pending bookings as EXPIRED in the API. This removes the need for a background cleanup job. Reassigning expired seats must never let the prior booking confirm.

## Current API

| Method and path | Access | Result |
| --- | --- | --- |
| `GET /api/auth/config` | Public | Project URL and publishable key, or null in the local guest preview. |
| `GET /api/me` | Bearer JWT | Verified ID, email and number of confirmed bookings belonging to the caller. |
| `GET /api/shows` | Public | Upcoming screenings, earliest first. |
| `GET /api/shows?title=orbit` | Public | Case-insensitive partial title search. |
| `GET /api/shows/:id` | Public | One upcoming screening, synopsis, venue and seat map with prices in paise. |
| `GET /api/shows/:id/seats` | Public | Availability and prices without customer details. |
| `POST /api/bookings` | Signed in | Accept `{ "showId": 3, "seatIds": [11, 12] }`. Return booking ID, total and expiry. |
| `GET /api/bookings/:id` | Owner | Booking status, total, deadline and current seats or confirmed tickets. |
| `POST /api/bookings/:id/mock-payment` | Owner | Accept `{ "outcome": "success" }` or `{ "outcome": "failure" }`. Repeat calls return the saved result. |
| `DELETE /api/bookings/:id/hold` | Owner | Release an active hold without a mock payment. |
| `GET /api/me/bookings` | Signed in | Active holds and confirmed tickets belonging to the caller. |

The client polls the visible seat map every 15 seconds. The transaction rechecks availability under row locks for every reservation. A saved PENDING booking past its deadline is returned as EXPIRED. Released holds and failed demo payments free the seats. Only success issues tickets.

All API requests share a limit of **120 per minute per connection IP**. Booking POST and DELETE requests also share a limit of **20 per minute per verified user**. Excess requests return HTTP 429 with a wait message and `Retry-After`. Read [Lesson 5](docs/rate-limiting.md) for the middleware order, tests and limitations.

By default the counters reset when Express restarts. Set `REDIS_URL` to [share counters across servers](docs/redis.md). Tabs on this Mac share the IP allowance. Supabase applies its own limits to signup and password login.

Use 400 for invalid input, 401 for a missing or invalid token, 404 for missing or inaccessible bookings and 409 for conflicting or expired holds. Refresh the seat map after a conflict.

## How booking works

**A five-minute hold is a saved booking with a deadline.** The database lock lasts only for the short transaction that creates or confirms it. The customer can spend minutes on checkout without keeping a database connection busy.

### Transaction 1 · Reserve all selected seats

1. Validate a nonempty list of distinct seat IDs. Start a transaction using [one checked-out pg client](https://node-postgres.com/features/transactions).
2. Lock the inventory rows in a consistent order with [FOR UPDATE](https://www.postgresql.org/docs/current/explicit-locking.html). This example assumes integer seat IDs.

   ```sql
   SELECT seat_id, price_paise, booking_id
   FROM app.show_seats
   WHERE show_id = $1 AND seat_id = ANY($2::int[])
   ORDER BY seat_id
   FOR UPDATE;
   ```

3. Check that every requested row exists. After acquiring the locks, read linked bookings in a fresh query. Use the [database clock](https://www.postgresql.org/docs/current/functions-datetime.html) to check the show start and existing holds. If any seat is sold or actively held, roll back the entire request.
4. Sum the seat prices. Insert a PENDING booking. Set its deadline to the earlier of five minutes from now and the show start. Assign all selected rows to that booking and commit.
5. Return the deadline to React. Show a countdown. The server decides whether the hold is still valid.

### Transaction 2 · Finish mock payment

1. Lock the user's booking row. If it already has a payment result, return that result and any existing tickets. A double-click must have no extra effect.
2. Lock the inventory rows still assigned to this booking in seat ID order. Recheck ownership, original seat count, show time and expiry **after** waiting for locks. Reject stale attempts without changing another person's hold.
3. For simulated success, save the payment, confirm the booking, insert one ticket per seat and record a single outbox event. For failure, save the failed payment, mark the booking FAILED and clear its seat assignments. Commit these changes together. A failed customer can start a fresh booking.
4. Roll back on unexpected errors. Always release the connection. This flow assumes an instant in-process mock. Keep network calls outside database transactions if you later integrate a gateway.

## Build order and acceptance checks

| Step | Finish when you can demonstrate this |
| --- | --- |
| 1. Catalog | Seed two showtimes for the same film. Search in mixed case and open either seat map. |
| 2. Auth | Create two test accounts. Guests can search and cannot reserve. |
| 3. Holds | Race two requests on separate database connections for A1. Exactly one succeeds and the other gets 409. A1 at another show remains available. |
| 4. Checkout | Pay successfully, refresh and retry payment. Only one payment and one ticket per selected seat exist. Simulated failure releases the seats. |
| 5. Edge cases | If A2 is held, requesting A1 and A2 leaves A1 free. Expire a hold in test data, reassign it and verify the original user cannot pay. A user cannot read or pay for someone else's booking. |
| 6. Demo | Open two browser profiles, race for a seat, complete checkout and show the winner's ticket in My bookings. |

## Phase 2 · System design exercises

Save each exercise for after the working demo. Run them locally, one at a time.

- **Redis (implemented)** — [Run two Express instances with shared counters](docs/redis.md). PostgreSQL still controls seat ownership.
- **Kafka (implemented)** — [Follow a booking from checkout to a mock notification](docs/kafka.md). Stop the broker during checkout, then watch the worker catch up.
- **Elasticsearch and change data capture (CDC)** — Start with [local Elasticsearch](https://www.elastic.co/docs/deploy-manage/deploy/self-managed/local-development-installation-quickstart) and a one-time import of movies. Later, use a local PostgreSQL copy of the catalog → [Debezium](https://debezium.io/documentation/reference/stable/connectors/postgresql.html) → Kafka → a small indexing consumer. Edit a title and measure how long it takes to appear. Fetch current showtimes and seat availability from PostgreSQL. [Supabase Free](https://supabase.com/pricing) excludes managed replication pipelines.
