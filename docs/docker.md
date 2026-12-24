# Lesson 8 · Run the project with Docker Compose

Open Docker Desktop and a terminal in the project root. Run `docker compose version` to check the CLI. On a Mac, if the terminal was open during Docker Desktop setup, reopen it. For a user-local Docker installation, you can also run `export PATH="$HOME/.docker/bin:$PATH"`.

## 1. Start your existing Supabase project

The [full setup](../compose.yaml) uses the same database and Auth accounts as the npm app. Stop any local Vite server using port 5173 and stop the npm notification worker before starting. Only one worker should publish from this database. Redis and Kafka run inside Docker.

```sh
docker compose up --build -d
docker compose ps
```

Open [Showtime](http://127.0.0.1:5173/). Search for a movie, sign in and confirm a demo booking. To watch the mock notification, run `docker compose logs -f notifications`. Ctrl+C stops following the logs.

**First-time Supabase setup**. Follow [Lesson 2](authentication.md) for the project URL, publishable key, database credentials and CA certificate. Compose mounts `server/.env` and `server/.local/prod-ca-2021.crt` read-only for the two Node processes. Keep `sslrootcert=.local/prod-ca-2021.crt` in the database URL. For an empty Supabase project or an expired schedule, use these commands before starting the stack.

```sh
docker compose build app
docker compose run --rm --no-deps app node --env-file=.env scripts/setup.js
```

Normal startup leaves the hosted schema alone. Confirming a booking writes to your configured database.

## 2. Understand the four containers

```text
Browser → 127.0.0.1:5173 → app:3000 → redis:6379
   │                         │
   └→ Supabase Auth          └→ Supabase PostgreSQL
                                     ↑
                              notifications ↔ kafka:9092
```

- The [Dockerfile](../Dockerfile) installs each workspace from the lockfile. Vite builds the React files in one stage. The final image contains those files and the server's runtime dependencies. The [build allowlist](../.dockerignore) excludes credentials and local data.
- An **image** is the packaged app. A **container** runs a command from an image. The same image starts Express in `app` and the outbox producer and consumer in `notifications`.
- Express serves React and `/api` on one origin. Docker forwards traffic from your computer's port 5173 to port 3000 in the container. The app listens on all container interfaces, while the host binding limits access to this computer.
- Inside a container, `127.0.0.1` refers to that container. Compose provides service names so Express can reach `redis` and the worker can reach `kafka`. Only the app publishes a host port.
- [Compose health checks](https://docs.docker.com/compose/how-tos/startup-order/) let Express wait for Redis and the worker wait for Kafka. Express can still handle checkout during a Kafka outage using the [booking outbox](kafka.md).

## 3. Check, rebuild and stop

Run this read-only check from the project root. It uses Node inside the running app to fetch React assets, auth configuration, private paths, search results and a seat map. It needs an upcoming show.

```sh
docker compose exec -T app node --input-type=module < docker/check.mjs
```

| Task | Command |
| --- | --- |
| See API and worker output | `docker compose logs -f app notifications` |
| Rebuild after editing code | `docker compose up --build -d` |
| Reload changed runtime files | `docker compose up -d --force-recreate app notifications` |
| Stop the full stack | `docker compose down` |

Kafka keeps its records in a named Docker volume across restarts. Redis counters reset. Stopping the containers stops the worker's database polling and leaves Supabase data in place. For hot reload during coding, stop Compose and use `npm run dev`.

## 4. Share a guest demo without credentials

The [preview](../compose.preview.yaml) runs the web app and a disposable PostgreSQL database. It uses the sample catalog and fictional seat assignments. Sign-in and new bookings require the full setup. Start this mode from a fresh clone without any env files.

```sh
docker compose -f compose.preview.yaml up --build -d
```

Open [the guest preview](http://127.0.0.1:5174/). Compare Orbit Nine at 6 PM and 9 PM. A1 and A2 are booked only for the earlier show. Check the app and then stop the preview with these commands.

```sh
docker compose -f compose.preview.yaml exec -T app node --input-type=module - --preview < docker/check.mjs
docker compose -f compose.preview.yaml down
```

The preview database lives in memory. Stopping it clears the sample data and starting it again generates a fresh schedule.
