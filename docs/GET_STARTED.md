# Get Started with OpenCASE

Install OpenCASE on a server with one command.

## What you need

- A Linux server connected to the internet (Ubuntu 22.04+ recommended). A small instance on AWS, GCP, Azure, or any cloud provider is sufficient for most use cases.
- **Docker** with **Docker Compose 2.24 or later** installed on the server
- A **domain name** pointing to your server (e.g. `case.example.com`) — required for automatic HTTPS via Let's Encrypt
- Ports **80** and **443** open in your firewall

---

## Install

On the server, run:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/1EdTech/OpenCASE/main/install.sh)
```

The script asks for your domain name and an email address for Let's Encrypt. Then it:

1. downloads the latest release into `./opencase`
2. writes the settings to `./opencase/.env`, with a new random admin password
3. starts OpenCASE from the release's published images
4. waits until OpenCASE responds, then prints its address and how to sign in

To read the script before running it, download it first: `curl -fsSLO https://raw.githubusercontent.com/1EdTech/OpenCASE/main/install.sh`, then `bash install.sh`.

- **A particular release:** `bash install.sh 1.2.3`. The [releases](https://github.com/1EdTech/OpenCASE/releases) list them.
- **Try it on your own computer:** answer `localhost`. OpenCASE then runs at http://localhost:3000, reachable only from that computer.
- **Without prompts:** set `OPENCASE_HOSTNAME` and `ACME_EMAIL` in the environment.

---

## Log in

The script prints the password of the system admin account:

| Field | Value |
|-------|-------|
| Email | `system-admin@local` |
| Password | `ADMIN_PASSWORD` in `opencase/.env` |

Sign in at your domain to start creating frameworks.

To access the Keycloak admin console (`https://YOUR_DOMAIN/admin/`), use username `admin` with the same password.

---

## Managing OpenCASE

Run these in the `opencase` folder:

```bash
docker compose ps                # see the services
docker compose logs -f opencase  # follow the logs of one service
docker compose down              # stop OpenCASE
docker compose up -d             # start it again
```

OpenCASE starts again by itself after the server restarts.

To update, run the install command again with `OPENCASE_DIR` set to the `opencase` folder. It keeps your settings and data. Add a version to pick the release; without one, you get the latest:

```bash
OPENCASE_DIR=$HOME/opencase bash <(curl -fsSL https://raw.githubusercontent.com/1EdTech/OpenCASE/main/install.sh) 1.2.3
```

The script prints this command for your install when it finishes.

---

## Architecture overview

All traffic enters through **Traefik**, which routes requests by URL path. In HTTPS mode, Traefik terminates TLS and redirects HTTP to HTTPS automatically.

![TLS Mode Flow](assets/get-started-tls-flow.png)

![Architecture](assets/get-started-architecture.png)

---

## Data persistence

Framework data is stored on the host filesystem under `apps/opencase/data/` (in the `opencase` folder for an install with the script). Back it up by copying that directory together with `.env`: `CGE_CREDENTIALS_ENCRYPTION_KEY` in `.env` encrypts the CASE Global credentials in the data, which cannot be read without it.

Keycloak data (users, realm configuration) and TLS certificates are stored in Docker named volumes. `docker compose down -v` deletes them.

---

## Install from source

To run code that is not released, build the images yourself:

```bash
git clone https://github.com/1EdTech/OpenCASE.git
cd OpenCASE
cp docs/env.example .env
```

In `.env`, set `OPENCASE_HOSTNAME` (your domain), `ADMIN_PASSWORD` (a strong password) and `ACME_EMAIL` (for Let's Encrypt). The file defaults to HTTPS mode; its comments describe HTTP-only mode for `localhost`. Then start it with `docker compose up -d --build`. The first run builds the images, so it takes a few minutes.

---

## Troubleshooting

**TLS certificate errors** — Verify your domain's DNS A record points to the server (`dig +short YOUR_DOMAIN`), ports 80 and 443 are open, and `ACME_EMAIL` is set in `.env`. Check `docker compose logs -f traefik` for details.

**Keycloak slow to start** — Normal on first boot while it initialises its database. Subsequent starts are faster.

**Connection refused** — Check that ports 80/443 are open in your firewall and all containers are running (`docker compose ps`).

**Authentication errors after changing hostname** — Verify `OPENCASE_HOSTNAME` in `.env` matches your domain, then restart with `docker compose down && docker compose up -d`.

**"Docker already has data of a Compose project"** — An earlier OpenCASE in a folder with the same name left Keycloak data, which keeps its own admin password. Install in a folder with another name (`OPENCASE_DIR=$PWD/opencase2`), or remove the volumes the message lists.

---

## Next steps

- Create a tenant via the Editor UI and start building frameworks
- Read the [Editor overview](../apps/editor/README.md) and [OpenCASE overview](../apps/opencase/README.md)
