**Lesson 5 · Control how often an API can be called**

Our server now returns HTTP 429 when a client sends more requests than its allowance. We use `express-rate-limit` and its memory store, which fits the single Express process in this college project.

| Requests | Allowance | Counter belongs to |
| --- | --- | --- |
| All routes under `/api` | 120 per 60 seconds | Connection IP |
| POST and DELETE under `/api/bookings` | 20 per 60 seconds | Verified Supabase user ID |

These values are starting choices for our demo. You can change them in [rateLimit.js](../server/src/middleware/rateLimit.js). No database migration, account upgrade or new service is required.

1. **Place the first check before expensive work.**

   [app.js](../server/src/app.js) mounts the IP limiter before every API route. A rejected request stops there. Express does not ask Supabase to verify its token and does not query PostgreSQL. Public search, seat-map polling, account reads and configuration requests share this allowance.

2. **Use the verified identity for booking changes.**

   [The booking router](../server/src/modules/bookings/routes.js) verifies the user first, then applies the booking counter, then parses the JSON and runs the handler. It counts holding seats, confirming or failing a demo payment, and releasing a hold together. Another signed-in user has a separate booking allowance, even on the same connection. A refreshed access token still maps to the same user ID.

   Validation failures count too. Repeatedly sending invalid seat selections still consumes work. Requests without valid authentication stop before the user counter, and they still consume the shared IP allowance.

   ```mermaid
   flowchart TD
       A[Request to /api] --> B{IP allowance left?}
       B -->|No| R[429 with Retry-After]
       B -->|Yes| C{Private route?}
       C -->|No| H[Route handler]
       C -->|Yes| D[Verify Supabase token]
       D --> E{POST or DELETE under /api/bookings?}
       E -->|No| H
       E -->|Yes| F{User allowance left?}
       F -->|No| R
       F -->|Yes| G[Parse and validate body]
       G --> H
   ```

3. **Understand the time window.**

   This is a fixed-window counter. The first counted request for a key starts its 60-second window. Each request adds one. Once the allowance is used, later requests receive 429 until that window expires. There can be bursts near a window boundary. The package explains its [window behaviour](https://express-rate-limit.mintlify.app/reference/configuration).

   For example, 20 booking changes use Alice's allowance. The next change receives 429. Alice can still read her bookings if the shared IP allowance has requests remaining. Reaching a limit does not undo existing holds or extend their deadlines.

4. **Tell the caller when to retry.**

   Our JSON response includes an error message and `retryAfterSeconds`. The `Retry-After` header carries the same wait time in seconds. Responses also include named `RateLimit` and `RateLimit-Policy` headers. An authenticated booking change can report both policies. The 429 response uses `Cache-Control: no-store`.

   [api.js](../client/src/api.js) preserves the server's error message. The catalog, account dialog and booking controls can therefore show “Try again in 30 seconds” instead of hiding the reason behind a generic error. This message reports the wait at response time. It is not a live countdown.

5. **Keep the limits separate from seat correctness.**

   The limiter controls how often requests reach the application. PostgreSQL transactions and row locks still decide which customer gets a seat. Requests within the allowance must pass the same booking checks as before. Rejected requests never create a new booking, payment or ticket.

6. **Know what is local to this setup.**

   Counters live in this Node.js process and reset when it restarts. Multiple backend processes would have separate counters. A later Redis exercise can give them a shared store. See the library's [memory-store limitations](https://express-rate-limit.mintlify.app/overview).

   All tabs on this Mac share the connection IP allowance. Vite proxies to Express over loopback, so local browser sessions share that IP too. People behind a shared public IP can likewise share an allowance. Express keeps its default `trust proxy` setting, so a caller cannot choose a new counter simply by changing `X-Forwarded-For`. Deployment behind a proxy needs [configuration matching that proxy](https://expressjs.com/en/guide/behind-proxies/).

   Signup and password login go directly from React to Supabase. Supabase applies its own [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) to those requests.

7. **Test without changing hosted records.**

   Run `npm test`. The [rate-limit tests](../server/tests/rateLimit.test.js) use real HTTP requests and small test allowances. They count calls to test Auth and database substitutes, proving that requests rejected by the IP limiter never reach either service. They also check separate user allowances, refreshed tokens, simultaneous requests and recovery after expiry. The existing PostgreSQL tests continue to cover booking correctness.

   For a manual check with the dev server running, run this command to inspect the headers. Repeated calls to this endpoint consume only the memory counter, without querying PostgreSQL.

   ```sh
   curl --include http://127.0.0.1:3000/api/auth/config
   ```

   Once the IP allowance is exhausted, the next request returns 429. Wait for the reported interval and try again. In the browser, reload after the interval to restore both catalog and sign-in settings.
