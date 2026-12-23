# Lesson 2 · How Showtime knows who signed in

Open [Showtime](http://127.0.0.1:5173/) with Supabase configured. Choose **Sign in → Create account**. After signup, open **My account**, refresh the page and sign out. The showtimes stay visible throughout. The account details belong to the signed-in user.

## 1. Follow one login

```mermaid
sequenceDiagram
    participant React
    participant Auth as Supabase Auth
    participant API as Express
    participant DB as PostgreSQL
    React->>API: GET /api/auth/config
    API-->>React: Project URL and publishable key
    React->>Auth: Email and password
    Auth-->>React: Session with access and refresh tokens
    React->>API: GET /api/me with Bearer access token
    API->>Auth: getUser(accessToken)
    Auth-->>API: Verified user ID and email
    API->>DB: Count confirmed bookings for that ID
    DB-->>API: Count
    API-->>React: ID, email and confirmedBookings
```

**Signup** creates a row in the project's managed `auth.users` table. The [bookings table](../database/migrations/002_booking.sql) already references its UUID. There is no second password table to maintain. If confirmation is enabled, [signup can return without a session](https://supabase.com/docs/reference/javascript/auth-signup) and the UI asks the user to check their inbox.

**Sign-in** authenticates an existing user. [Account.jsx](../client/src/Account.jsx) calls `signInWithPassword` through the SDK. Supabase receives the password directly. The JavaScript client keeps track of the session and refreshes short-lived access tokens.

**Reload** triggers the SDK's [auth state listener](https://supabase.com/docs/reference/javascript/auth-onauthstatechange). When a session exists, [supabase.js](../client/src/supabase.js) sends only the access token to Express in the Authorization header. Keep both tokens private.

**Sign-out** calls [signOut with local scope](https://supabase.com/docs/reference/javascript/auth-signout). This ends the current session and clears its account view. Other devices can stay signed in.

## 2. Understand the two checks

**Authentication** answers “Who made this request?” The [requireUser middleware](../server/src/auth.js) takes the bearer JWT and calls [getUser(token)](https://supabase.com/docs/reference/javascript/auth-getuser). This costs one Auth network request per protected call and keeps verification easy to follow. Missing or invalid credentials return HTTP 401. A temporary Auth outage returns 503.

**Authorization** answers “Which data may this user see?” The [account route](../server/src/app.js) passes the verified ID as the SQL parameter `$1`.

```sql
SELECT count(*)::int AS confirmed
FROM app.bookings
WHERE user_id = $1 AND status = 'CONFIRMED';
```

Suppose Asha has one confirmed booking and Ravi has none. Even if Ravi requests `/api/me?user_id=asha`, Express ignores the supplied ID. The SQL parameter still contains Ravi's verified UUID, so the result is zero.

## 3. Configure a fresh project

Skip this section if your local `server/.env` is already set up. These steps are for a new installation.

1. Choose a dedicated free project. Under Authentication, enable email/password signup. Add `http://127.0.0.1:5173/` to [allowed redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls). For a closed classroom demo you can disable **Confirm email**. This allows anyone to register an unverified address. Use fictional data for the demo and enable verification before public use.
2. Copy [server/.env.example](../server/.env.example) to `server/.env`. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from the same project. The browser can see both. Never put a secret or service-role key here. [Supabase explains the different key types](https://supabase.com/docs/guides/getting-started/api-keys).
3. In **Database → Settings → SSL configuration**, download the [CA certificate](https://supabase.com/docs/guides/platform/ssl-enforcement). Save it as `server/.local/prod-ca-2021.crt`. Create the directory if necessary.
4. In **Connect → Direct → Session pooler**, copy the project user and host into the example `DATABASE_URL`. Remove the leading comment marker and keep one active URL line. Put the actual database password in `PGPASSWORD` separately. This avoids percent-encoding punctuation in the URI. The root npm commands run the server from `server/`, so the certificate path is relative to that folder.
5. Stop the dev server. Run `npm run db:setup` to install the cinema tables and example schedule. Run `npm run dev` to connect. Local fake accounts and example tickets are skipped. The hosted catalog starts with 288 available seats.

Both `server/.env` and `server/.local/` are ignored by Git. Avoid logging request headers, tokens or passwords. All blank settings give the guest preview. For a working hosted booking system, use Auth and PostgreSQL from the **same project** so user IDs match.

## 4. Try it yourself

- Open [the public shows endpoint](http://127.0.0.1:3000/api/shows). It returns the schedule.
- Open [the protected account endpoint](http://127.0.0.1:3000/api/me) in a new tab. Expect 401, even if the app is signed in. A normal address-bar visit omits the bearer header that React sends.
- In the app, open **My account**. The authenticated call shows the confirmed booking count. With a new account it should be zero.
- Run `npm test` to see invalid-token, privacy and outage tests. They run the real SDK against a simulated Auth endpoint and a separate temporary PostgreSQL instance. They never create users on your hosted project.
