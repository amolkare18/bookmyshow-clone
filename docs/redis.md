# Lesson 6 · Share one rate limit across two servers

Suppose Alice sends 12 booking changes to server A and 9 to server B in one minute. Each server sees fewer than 20 requests if it counts locally. With Redis, both servers see the same total and reject the 21st request with HTTP 429.

## 1. Follow a request

1. [server.js](../server/src/server.js) checks `REDIS_URL`. Leave it empty to keep the original in-memory counters. Set it to the same Redis instance for every server that should share limits.
2. [redis.js](../server/src/middleware/redis.js) opens one Redis connection per process. Both limiters use it. Separate key prefixes distinguish the two counters.
3. [The middleware](../server/src/middleware/rateLimit.js) counts each API request by IP. For booking changes, a second check runs after Supabase verifies the user. Signing in again gives Alice the same user ID.
4. The Redis adapter runs a short script as one atomic operation. It starts a counter with a 60-second expiry or increments an existing counter while keeping its deadline. Concurrent requests receive distinct counts. Express compares each count to the allowance.
5. Allowed requests continue to the route handler. [PostgreSQL row locks](booking.md) still decide who gets A1. The five-minute seat hold is independent of the 60-second Redis counters.

| Example Redis key | Limit per minute |
| --- | --- |
| `bookmyshow:limits:ip:127.0.0.1` | 120 API requests |
| `bookmyshow:limits:user:<verified-user-id>` | 20 booking changes |

## 2. Try it in VS Code

Use terminals opened at the project root. On a Mac with Homebrew, run `brew install redis` once if Redis is missing. Run `npm ci` after a fresh checkout.

**Terminal 1** — Start the local demo. Leave it running until you finish.

```sh
npm run redis
```

**Terminal 2** — Run the experiment with two temporary Express servers.

```sh
npm run test:redis
```

The [tests](../server/tests/redis.integration.js) send 12 concurrent requests with a shared limit of 3. Expect 3 successes and 9 rejections. They also check user identity, expiry and a broken connection. They use real Redis with temporary keys and stand-ins for Auth and PostgreSQL.

## 3. Inspect the real API

With Redis still running, start the app in terminal 2. The command sets the URL for this run only. Keep port 3000 for Vite.

```sh
REDIS_URL=redis://127.0.0.1:6380 npm run dev
```

To try a second API with the same configured Supabase database, run this in terminal 3. For local guest mode, stick to the experiment above because the embedded database needs a single launcher.

```sh
PORT=3001 REDIS_URL=redis://127.0.0.1:6380 npm run dev -w server
```

In a fourth terminal, try these requests before opening the frontend.

```sh
curl -i http://127.0.0.1:3000/api/auth/config
curl -i http://127.0.0.1:3001/api/auth/config
redis-cli -p 6380 TTL bookmyshow:limits:ip:127.0.0.1
```

With a fresh window and no other traffic, the `RateLimit` header shows `r=119` then `r=118`. The TTL command shows seconds remaining until the key expires.

## 4. Stop Redis and observe

- Press Ctrl+C in terminal 1. Both servers return **503** when they cannot check a limit. Switching to independent counters during an outage would give clients extra requests.
- Restart Redis with `npm run redis`. Running servers reconnect. This demo disables Redis persistence, so a Redis restart clears the counters. Restarting only Express preserves them until expiry.
- If Redis is unavailable at startup and `REDIS_URL` is set, the API exits with a setup message. Start Redis first, then retry.
- Stop each process with Ctrl+C. Running `npm run dev` without a configured Redis URL returns to the single-process setup. No database migration is needed.
