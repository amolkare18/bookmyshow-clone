# Deploy the movie app to Vercel Hobby

Use the [Container runtime](https://vercel.com/docs/functions/runtimes/container) to build the existing [Dockerfile](../Dockerfile). The same Express server serves React and `/api`. Only the HTTP app runs on Vercel. Docker Compose remains the local setup for the app, Redis, Kafka and notifications.

## 1. Prepare Supabase

Use the same project for PostgreSQL and Auth. If you already have a working local booking app, keep its database. For a fresh database, follow [the database and Auth setup](authentication.md#3-configure-a-fresh-project) and run `npm run db:setup` once from the repository root. The deployed app expects the tables and demo catalog to exist.

**Before sharing a public URL**, review the signup setting. Turning off Confirm email permits unverified addresses. For a classroom demo you can create test accounts first, then disable new signups. For public registration, enable email verification and configure [email delivery](https://supabase.com/docs/guides/auth/auth-smtp). Supabase’s default sender is restricted to project team addresses.

## 2. Import the repository

1. Open [Vercel New Project](https://vercel.com/new) in your personal Hobby workspace. Under **Import Git Repository**, select `amolkare18/bookmyshow-clone`. If GitHub asks which repositories to share, select only this repository.
2. Keep **Root Directory** at the repository root (`./`). Select **Container** if prompted. Leave build, install and output overrides empty. The Dockerfile runs the builds.
3. [vercel.json](../vercel.json) selects the container preset and Dublin (`dub1`), near this demo's Supabase database in Ireland. Keep [system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables) enabled so Express can identify Vercel's forwarding proxy.

## 3. Add environment variables before deploying

Use **Production** scope for the demo database. Set passwords and Redis credentials as [Secrets](https://vercel.com/docs/environment-variables/sensitive-environment-variables). If the import screen only allows all environments, create the project without credentials first, then add the values under **Settings → Environment Variables** for Production and redeploy. An unconfigured deployment cannot serve the database.

| Name | Value |
| --- | --- |
| `PORT` | `3000` so Vercel routes requests to the HTTP server inside the container. |
| `DATABASE_URL` | Supabase **Connect → Transaction pooler**, port `6543`. Use the password-free URL shown below. |
| `PGPASSWORD` | The database password already in `server/.env`, without the surrounding quotes. |
| `DATABASE_CA_CERT` | The full text of the Supabase CA certificate, including the BEGIN and END lines. |
| `SUPABASE_URL` | Copy the project URL from `server/.env`. |
| `SUPABASE_PUBLISHABLE_KEY` | Copy the browser-safe publishable key from `server/.env`. Never use a service-role key here. |
| `REFRESH_DEMO_SHOWS` | Recommended for this demo. Set `true` to add tomorrow's six shows at server startup when the schedule is empty. Leave unset to manage showtimes manually. |
| `REDIS_URL` | Optional. Use a hosted [Upstash Redis TLS URL](https://upstash.com/docs/redis/quickstarts/express) beginning with `rediss://`. Omit for per-container limits. |

Replace both placeholders with the project reference and **exact host** shown in Supabase.

```text
postgresql://postgres.PROJECT_REF@POOLER_HOST:6543/postgres
```

With the existing demo's session pooler URL you can keep the same host, change port 5432 to 6543 and remove the query string for Vercel. Keep your Mac's `server/.env` unchanged. The [transaction pooler](https://supabase.com/docs/guides/database/connecting-to-postgres#shared-pooler-transaction-mode) suits short-lived containers. Each booking transaction still uses one checked-out database client through commit or rollback.

From the repository root on macOS, copy the CA certificate with the command below and paste it into `DATABASE_CA_CERT`. The server uses this CA to verify the database over TLS. The path on the Mac is unavailable in the deployed container.

```sh
pbcopy < server/.local/prod-ca-2021.crt
```

Keep the values in Vercel settings. Never commit `server/.env`, use a `VITE_` prefix for database credentials, or upload your entire local directory. Leave Redis unset if you only have a local Redis address. The app uses PostgreSQL row locks for seat safety regardless of the rate-limit store.

## 4. Deploy and check the live URL

1. Click **Deploy** and copy the production HTTPS address. Set the Supabase Auth **Site URL** and add the exact HTTPS origin with a trailing slash to [Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls). Keep your existing local redirect if you still develop on your Mac.
2. Open `/api/shows` on that address. Expect upcoming screenings. A new schedule appears only when the server starts with `REFRESH_DEMO_SHOWS=true` and no future shows remain. This adds 288 seat rows and keeps old purchases. A running instance that outlasts the schedule needs a new startup or a manual `npm run db:setup` from your configured Mac.
3. Search for Orbit Nine and open the seat map. Check that a signed-out request to `/api/me` returns 401. Sign in with a demo account, hold two seats and confirm a simulated payment. The purchase writes to your existing Supabase database.
4. Confirm both tickets appear after reloading **My account**. The outbox can accumulate events while Kafka is offline. To print mock notifications, start one local worker against the same database using [the Docker instructions](docker.md). Avoid running two publishers against the same outbox.

After changing environment settings, redeploy. Keep production credentials out of previews. A preview needs a separate configured test database to support bookings.
