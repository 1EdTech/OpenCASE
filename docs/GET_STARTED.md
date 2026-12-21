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
| Email | `system-admin@example.com` |
| Password | `ADMIN_PASSWORD` in `opencase/.env` |

Sign in at your domain to start creating frameworks.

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

OpenCASE keeps all its data in one folder on the host, `apps/opencase/data/`: the frameworks, and Better Auth's database (`auth.sqlite`: users, sessions, API keys). With the script, this folder is in the `opencase` folder. The API runs as the `node` user (uid 1000), which owns the files in it. `docker compose down -v` does not delete this folder. It deletes only the TLS certificates, which Let's Encrypt issues again.

Back up the data folder together with `.env`. The data needs two secrets from `.env`: `BETTER_AUTH_SECRET` encrypts Better Auth's signing keys, and `CGE_CREDENTIALS_ENCRYPTION_KEY` encrypts the CASE Global credentials. Stop the API while you copy, because a copy of `auth.sqlite` that is made while the API writes to it can be damaged. Run these commands in the folder that has `.env`:

```sh
docker compose stop opencase &&
  (umask 077 && tar -czf ~/opencase-backup-$(date +%Y%m%d-%H%M%S).tar.gz .env apps/opencase/data)
docker compose start opencase
```

The backup contains secrets: keep it private.

To restore a backup, use the same folder, or install the same release of OpenCASE in a new folder (for example, on a new server). In a new folder, first copy the `BETTER_AUTH_SECRET` and `CGE_CREDENTIALS_ENCRYPTION_KEY` lines from the backup into `.env`, in place of the lines that are there. This command shows them: `tar -xzOf BACKUP .env | grep -E '^(BETTER_AUTH_SECRET|CGE_CREDENTIALS_ENCRYPTION_KEY)='`. Then run these commands in that folder, with the name of your backup file in place of `BACKUP`:

```sh
tar -tzf BACKUP apps/opencase/data/auth.sqlite &&
  docker compose stop opencase &&
  mv apps/opencase/data apps/opencase/data.before-restore &&
  tar -xzf BACKUP apps/opencase/data &&
  docker compose up -d
```

The API gives the restored files to the `node` user when it starts. When the restored OpenCASE works, delete `apps/opencase/data.before-restore`. Its files belong to uid 1000; if your user has a different uid, use `sudo rm -r`.

---

## Install from source

To run code that is not released, build the images yourself:

```bash
git clone https://github.com/1EdTech/OpenCASE.git
cd OpenCASE
cp docs/env.example .env
```

In `.env`, set `OPENCASE_HOSTNAME` (your domain), `ADMIN_PASSWORD` (a strong password), `ACME_EMAIL` (for Let's Encrypt), and `BETTER_AUTH_SECRET` and `CGE_CREDENTIALS_ENCRYPTION_KEY` (each the output of `openssl rand -hex 32`). The file defaults to HTTPS mode; its comments describe HTTP-only mode for `localhost`. Then start it with `docker compose up -d --build`. The first run builds the images, so it takes a few minutes.

---

## Troubleshooting

**TLS certificate errors** — Verify your domain's DNS A record points to the server (`dig +short YOUR_DOMAIN`), ports 80 and 443 are open, and `ACME_EMAIL` is set in `.env`. Check `docker compose logs -f traefik` for details.

**Connection refused** — Check that ports 80/443 are open in your firewall and all containers are running (`docker compose ps`).

**Authentication errors after changing hostname** — Verify `OPENCASE_HOSTNAME` in `.env` matches your domain, then restart with `docker compose down && docker compose up -d`.

---

## Next steps

- Create a tenant via the Editor UI and start building frameworks
- Read the [Editor overview](../apps/editor/README.md) and [OpenCASE overview](../apps/opencase/README.md)
