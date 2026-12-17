#!/usr/bin/env bash
# Installs OpenCASE from the published images of a release, or updates an install to another release.
#
#   bash install.sh [VERSION]
#
# VERSION defaults to the latest release. These settings are asked for unless set in the environment:
#   OPENCASE_HOSTNAME  this server's domain name, or localhost to try OpenCASE on this computer
#   ACME_EMAIL         email for Let's Encrypt certificate notices (with a domain name)
# OPENCASE_DIR is where to install (default: ./opencase). To update, run the script again with the same one.
set -euo pipefail

repo=1EdTech/OpenCASE
dir="${OPENCASE_DIR:-$PWD/opencase}"

fail() {
  echo "install.sh: $*" >&2
  exit 1
}

# Sets the variable named $1 from the terminal unless it is set: stdin may be this script.
ask() {
  if [[ -z "${!1:-}" ]]; then
    { : </dev/tty; } 2>/dev/null || fail "Set $1."
    local answer
    read -r -p "$2${3:+ [$3]}: " answer </dev/tty
    printf -v "$1" '%s' "${answer:-${3:-}}"
  fi
}

secret() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

env_value() { grep -m1 "^$1=" .env | cut -d= -f2- || true; }

# Replaces or adds KEY=VALUE in .env, keeping the file's permissions.
set_env() (
  umask 077
  awk -v key="$1" -v value="$2" 'index($0, key "=") == 1 { print key "=" value; found = 1; next } { print }
    END { if (!found) print key "=" value }' .env >.env.new
  cat .env.new >.env
  rm .env.new
)

for tool in curl tar docker; do
  command -v "$tool" >/dev/null || fail "Install $tool first."
done
docker info >/dev/null 2>&1 || fail 'Cannot reach Docker. Start it, or run this as a user who can use it (docker group, or sudo).'
compose="$(docker compose version --short 2>/dev/null)" || fail 'Install Docker Compose 2.24 or later.'
IFS=. read -r major minor _ <<<"${compose#v}"
((major > 2 || (major == 2 && minor >= 24))) || fail "Docker Compose $compose is too old: install 2.24 or later."

version="${1:-}"
version="${version#v}"
if [[ -z "$version" ]]; then
  latest="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest")" ||
    fail 'Cannot reach GitHub to find the latest release.'
  version="${latest##*/tag/v}"
fi
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "No OpenCASE release found: $version"

mkdir -p "$dir"
cd "$dir"
echo "Downloading OpenCASE $version to $dir"
curl -fsSL "https://github.com/$repo/archive/refs/tags/v$version.tar.gz" | tar -xzf - --strip-components=1
[[ -f docker-compose.release.yml ]] || fail "OpenCASE $version predates this script: install a later release."

password=""
if [[ -f .env ]]; then
  echo "Keeping the settings in $dir/.env"
  set_env COMPOSE_FILE docker-compose.yml:docker-compose.release.yml
  set_env OPENCASE_VERSION "$version"
else
  # Keycloak keeps its first admin password, so data of an earlier install would refuse the new one.
  project="$(basename "$dir" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
  volumes="$(docker volume ls -q --filter "label=com.docker.compose.project=$project" | tr '\n' ' ')"
  [[ -z "$volumes" ]] || fail "Docker already has data of a Compose project named $project: ${volumes% }." \
    "Install in a folder with another name (OPENCASE_DIR), or remove those volumes."
  ask OPENCASE_HOSTNAME "Domain name of this server, or localhost to try OpenCASE here" localhost
  host="$(printf '%s' "$OPENCASE_HOSTNAME" | tr '[:upper:]' '[:lower:]')"
  password="$(secret 16)"
  if [[ "$host" == localhost ]]; then
    tls="TRAEFIK_CONFIG=traefik/traefik-http.yml
TRAEFIK_PORTS_WEB=127.0.0.1:3000:3000
TRAEFIK_PORTS_ALT=127.0.0.1:8080:8080
KEYCLOAK_SSL_REQUIRED=none
OPENCASE_SCHEME=http
OPENCASE_PORT_SUFFIX=:3000"
  else
    [[ "$host" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] ||
      fail "Give a domain name for HTTPS, or localhost: $host"
    ask ACME_EMAIL "Email for Let's Encrypt certificate notices"
    [[ "$ACME_EMAIL" == ?*@?* ]] || fail "Give an email address for Let's Encrypt: $ACME_EMAIL"
    echo "The domain $host must point to this server, with ports 80 and 443 open, for its certificate."
    tls="TRAEFIK_CONFIG=traefik/traefik-https.yml
TRAEFIK_PORTS_WEB=443:443
TRAEFIK_PORTS_ALT=80:80
KEYCLOAK_SSL_REQUIRED=external
OPENCASE_SCHEME=https
OPENCASE_PORT_SUFFIX=
ACME_EMAIL=$ACME_EMAIL"
  fi
  (
    umask 077
    cat >.env <<EOF
# Written by install.sh. docs/env.example describes every setting.
COMPOSE_FILE=docker-compose.yml:docker-compose.release.yml
OPENCASE_VERSION=$version
OPENCASE_HOSTNAME=$host
$tls
# The Keycloak admin, and system-admin@local in OpenCASE.
ADMIN_PASSWORD=$password
# Encrypts the CASE Global credentials OpenCASE stores. Changing it makes them unreadable.
CGE_CREDENTIALS_ENCRYPTION_KEY=$(secret 32)
EOF
  )
fi

docker compose up -d --remove-orphans || fail 'OpenCASE did not start: see the messages above.'

host="$(env_value OPENCASE_HOSTNAME)"
scheme="$(env_value OPENCASE_SCHEME)"
realm="$(env_value KEYCLOAK_REALM)"
prefix="$(env_value OIDC_CLIENT_ID_PREFIX)"
tenant="$(env_value DEFAULT_TENANT_ID)"
url="${scheme:-http}://$host$(env_value OPENCASE_PORT_SUFFIX)"
# Check through this server even if the domain's DNS points elsewhere.
resolve=()
[[ "$scheme" != https ]] || resolve=(--resolve "$host:443:127.0.0.1")
echo "Waiting for OpenCASE at $url"
deadline=$((SECONDS + 300))
# The sign-in page opens once OpenCASE has set up Keycloak for the editor.
signin="/realms/${realm:-opencase}/protocol/openid-connect/auth?response_type=code&scope=openid"
signin="$signin&client_id=${prefix:-tenant-}${tenant:-system}&redirect_uri=$url/"
for path in /health "$signin" /; do
  until curl -fs -o /dev/null ${resolve[@]+"${resolve[@]}"} "$url$path"; do
    ((SECONDS < deadline)) || fail "$url$path did not respond in 5 minutes. See: docker compose ps; docker compose logs"
    sleep 5
  done
done

echo
echo "OpenCASE $version is running at $url"
if [[ -n "$password" ]]; then
  echo "Sign in as system-admin@local with the password $password"
  echo "It is ADMIN_PASSWORD in $dir/.env, also for the Keycloak admin console ($url/admin/, user admin)."
fi
echo "Manage it in $dir with docker compose: ps, logs -f, down, up -d."
echo "To update: OPENCASE_DIR=$dir bash install.sh [VERSION]"
