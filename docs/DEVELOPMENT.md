# Development Guide

This guide covers local setup, day-to-day development commands, and infrastructure details for the OpenCASE monorepo.

For deployment to a remote server, see the [Get Started Guide](GET_STARTED.md).

---

## Quick Start

Start all services with a single command:

```bash
docker-compose up --build
```

Access the application at: **http://localhost:3000**

---

## Dev Mode (Hot Reload)

For active development with hot-reload on both Editor and OpenCASE:

```bash
docker-compose -f docker-compose.yml -f docker-compose.dev.yml up
```

This enables:
- **Editor**: Vite HMR — edit `apps/editor/src/*` for instant reload
- **OpenCASE**: ts-node-dev — edit `apps/opencase/src/*` for auto-restart

Both OpenCASE Dockerfiles (`Dockerfile` and `Dockerfile.dev`) install Alpine packages `python3`, `make`, and `g++` so native modules (`better-sqlite3`, `bcrypt`) can compile during `npm install`.

First time or after changing dependencies:
```bash
docker-compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

The Editor keeps `node_modules` in the Docker volume `editor_node_modules`. Dev containers run `npm install` on start so new packages (e.g. `better-auth`) land in that volume. If Vite still cannot resolve a dependency after a pull, reset the volume once:

```bash
docker compose down
docker volume rm opencase_editor_node_modules
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

## Production Mode

For production-like builds (no hot-reload):

```bash
docker-compose up --build
```

---

## Services

| Service | Internal Port | Description |
|---------|---------------|-------------|
| Traefik | 3000 | Reverse proxy (main entry point) |
| Traefik Dashboard | 8080 | Traefik admin UI |
| Editor | 5173 | React frontend (nginx; the Vite dev server in dev mode) |
| OpenCASE | 8080 | CASE API backend + Better Auth (`/api/auth`) |
| Mailpit | 8025 / 1025 | Dev email capture (Web UI / SMTP), in dev mode |

## URLs

| URL | What |
|-----|------|
| http://localhost:3000 | Editor UI |
| http://localhost:3000/ims/case/v1p1/CFDocuments | CASE API |
| http://localhost:3000/api/auth | Better Auth (sessions, OAuth token, JWKS) |
| http://localhost:3000/health | API health check |
| http://localhost:8080 | Traefik Dashboard |
| http://localhost:8025 | Mailpit UI (dev emails), in dev mode |

## Default Credentials

| Service | Username / Email | Password |
|---------|------------------|----------|
| System Admin | `AUTH_SYSTEM_ADMIN_EMAIL` (default `system-admin@example.com`) | `ADMIN_PASSWORD` (default `admin`) |

Browser password managers may warn that `admin` appears in breach lists; that warning is unrelated to OpenCASE auth. After email/password sign-in the app should leave `#/login` automatically once the session is established.

Identity is handled in-process by **Better Auth** (SQLite at `data/auth.sqlite`). There is no separate identity console.

---

## Email & Password Management

### Mailpit (Dev Email)

All transactional emails (password resets, etc.) are captured by [Mailpit](https://github.com/axllent/mailpit) in development. No emails leave the local environment.

- **Web UI**: http://localhost:8025 — view all captured emails
- **SMTP**: `mailpit:1025` (internal Docker network)

Mailpit starts in dev mode (`docker-compose.dev.yml`). OpenCASE sends password-reset mail through SMTP (`SMTP_HOST` / `SMTP_PORT`); in dev mode that points at Mailpit.

### Forgot Password

Click **"Forgot password?"** on the login screen. Better Auth sends a password reset email. In development, the email is captured by Mailpit — open http://localhost:8025 to find the reset link.

### Change Password

Authenticated users can change their password via the user menu (home screen and editor). **"Change password"** opens an in-app dialog (Better Auth session); it is hidden for federated SSO-only accounts.

---

## Routing

Traefik routes requests based on path:

| Path Pattern | Service | Description |
|--------------|---------|-------------|
| `/` | editor | React SPA (catch-all, lowest priority) |
| `/ims/*` | opencase | CASE Provider API (read) |
| `/management/*` | opencase | Management API (write) |
| `/api/auth/*` | opencase | Better Auth (login, session, OAuth, SSO callbacks) |
| `/health` | opencase | Health check |

---

## Configuration

See `docs/env.example` for available environment variables. Copy it to `.env` to customise:

```bash
cp docs/env.example .env
```

The template defaults to HTTP on port 3000 (`TRAEFIK_CONFIG=traefik/traefik-http.yml`). The `.env` file is the single source of truth — `docker-compose.yml` reads all configurable values from it.

If you already have a `.env` from an older checkout that still has the **HTTPS** block active, Traefik will not listen on `:3000` and `http://localhost:3000` will fail. Switch to the HTTP block (or delete `.env` and recopy the template), then recreate:

```bash
docker compose down
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

### Traefik "404 page not found"

That response means Traefik has no matching router (not an Editor SPA miss). Check:

1. `.env` uses the HTTP block and `OPENCASE_HOSTNAME=localhost` (or browse the hostname you set).
2. `docker compose ps` shows `traefik`, `editor`, and `opencase` running.
3. Traefik dashboard at http://localhost:8080 lists the `editor` and `opencase-*` routers.
4. Compose project network is `opencase_opencasenet` (`docker compose` project name is pinned to `opencase` in `docker-compose.yml`).

---

## Testing

### Editor

```bash
cd apps/editor
npm run test          # Single run
npm run test:watch    # Watch mode
```

Tests cover the pure domain and layout logic — reducer, geometry helpers, layout algorithms, topology detection, and factories. See the [Editor Developer Guide](../apps/editor/docs/DEVELOPER.md) for details.

### OpenCASE

```bash
cd apps/opencase
npm run test          # Single run
npm run test:watch    # Watch mode
```

---

## Common Operations

### Viewing Logs

```bash
# All services
docker-compose logs -f

# Specific service
docker-compose logs -f editor
docker-compose logs -f opencase
```

### Rebuilding

```bash
# Rebuild all services
docker-compose up --build

# Rebuild specific service
docker-compose up --build opencase
```

### Stopping

```bash
# Stop all services
docker-compose down

# Also remove the volumes (TLS certificates, the editor's node_modules).
# The data in apps/opencase/data stays: for a clean slate, remove that folder too.
docker-compose down -v
```

---

## Releases

To release, run the **Release** workflow on main (Actions → Release → Run workflow) and pick the part of the version to increase: patch, minor or major. It publishes the API and editor images, `ghcr.io/1edtech/opencase` and `ghcr.io/1edtech/opencase-editor`, for linux/amd64 and linux/arm64 and tagged `X.Y.Z`. Then it tags the commit `vX.Y.Z` and creates a GitHub release with notes from the merged pull requests.

The editor image reads its settings from `OPENCASE_*` variables when it starts: see `apps/editor/docker/runtime-config.sh`.

`install.sh` installs or updates a release on a server: see the [Get Started Guide](GET_STARTED.md).

---

## Project Structure

```
monorepo/
├── docker-compose.yml        # Production-like environment
├── docker-compose.dev.yml    # Dev overrides (hot-reload)
├── env.example               # Environment variable template
├── AGENTS.md                 # AI assistant guidance
├── README.md                 # Project overview
└── apps/
    ├── editor/               # React frontend
    │   ├── Dockerfile
    │   ├── Dockerfile.dev
    │   ├── src/
    │   │   ├── app/          # App shell, providers, routing
    │   │   ├── domain/       # CASE entities (Framework, Item, Association)
    │   │   ├── application/  # Use-cases, mappers, ports
    │   │   ├── infrastructure/ # API clients, persistence
    │   │   └── ui/
    │   │       ├── editor/
    │   │       │   ├── state/          # EditorContext (React provider)
    │   │       │   │   ├── helpers/    # Pure geometry & adjacency utils
    │   │       │   │   ├── editorReducer.ts  # Pure state reducer
    │   │       │   │   └── editorFactories.ts
    │   │       │   ├── layout/         # Pure layout algorithms
    │   │       │   │   ├── hierarchyLayout.ts
    │   │       │   │   ├── starLayout.ts
    │   │       │   │   ├── treeLayout.ts
    │   │       │   │   ├── detectTopology.ts
    │   │       │   │   └── applyInitialLayout.ts
    │   │       │   ├── reactflow/      # React Flow types, mapping, components
    │   │       │   └── components/     # Canvas, header, dialogs
    │   │       └── home/               # Home screen, framework cards
    │   └── ...
    └── opencase/             # Node.js backend
        ├── Dockerfile
        ├── Dockerfile.dev
        ├── data/             # Persisted framework data
        └── ...
```
