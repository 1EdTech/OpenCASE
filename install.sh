#!/usr/bin/env bash

function error_handler() {
  echo >&2 "Exited with BAD EXIT CODE '${3}' in file '${1}' at line ${2}."
  exit "$3"
}
trap 'error_handler "${BASH_SOURCE[0]}" "${LINENO}" "$?"' ERR
set -o errtrace -o errexit -o nounset -o pipefail

# Installs OpenCASE from the published images of a release, or updates an install to another release.
#
#   bash install.sh [VERSION]
#
# VERSION defaults to the latest release. These settings are asked for unless set in the environment:
#   OPENCASE_HOSTNAME  this server's domain name, or localhost to try OpenCASE on this computer
#   ACME_EMAIL         email for Let's Encrypt certificate notices (with a domain name)
# OPENCASE_DIR is where to install (default: ./opencase). To update, run the script again with the same one.

repo=1EdTech/OpenCASE
dir="${OPENCASE_DIR:-$PWD/opencase}"
release_compose_file=docker-compose.yml:docker-compose.release.yml
version="" host="" password="" url=""

function fail() {
  echo "install.sh: $*" >&2
  exit 1
}

# Sets the variable named $1 from the terminal unless it is set: stdin may be this script.
function ask() {
  if [[ -z "${!1:-}" ]]; then
    { : </dev/tty; } 2>/dev/null || fail "Set $1."
    local answer
    read -r -p "$2${3:+ [$3]}: " answer </dev/tty
    printf -v "$1" '%s' "${answer:-${3:-}}"
  fi
}

function secret() {
  od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'
}

# Prints the value of KEY $1 in .env; nothing if .env has no such line.
function env_value() {
  awk -v key="$1" 'index($0, key "=") == 1 { print substr($0, length(key) + 2); exit }' .env
}

# Replaces or adds KEY=VALUE in .env. The rename replaces .env in one step, so it is never left half written.
function set_env() (
  umask 077
  awk -v key="$1" -v value="$2" 'index($0, key "=") == 1 { print key "=" value; found = 1; next } { print }
    END { if (!found) print key "=" value }' .env >.env.new
  mv .env.new .env
)

function check_prerequisites() {
  local tool compose major minor
  for tool in curl tar docker; do
    command -v "$tool" >/dev/null || fail "Install $tool first."
  done
  docker info >/dev/null 2>&1 || fail 'Cannot reach Docker. Start it, or run this as a user who can use it (docker group, or sudo).'
  docker compose version >/dev/null || fail 'Install Docker Compose 2.24 or later.'
  compose="$(docker compose version --short)"
  IFS=. read -r major minor _ <<<"${compose#v}"
  ((major > 2 || (major == 2 && minor >= 24))) || fail "Docker Compose $compose is too old: install 2.24 or later."
}

# Sets version to $1, or to the latest release.
function resolve_version() {
  version="${1#v}"
  if [[ -z "$version" ]]; then
    local latest
    # || true: with errtrace, bash 3.2 would also report the failure from inside $(...). curl prints its
    # error either way, and anything but a release's address stops the install.
    latest="$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest" || true)"
    [[ "$latest" == */releases/tag/v* ]] || fail "Cannot find the latest OpenCASE release on GitHub: $latest"
    version="${latest##*/tag/v}"
  fi
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "No OpenCASE release found: $version"
}

# Downloads the whole release and checks it before it changes any file in the folder.
function download_release() {
  local tarball
  tarball="$(mktemp)"
  echo "Downloading OpenCASE $version to $dir"
  if ! curl -fsSL -o "$tarball" "https://github.com/$repo/archive/refs/tags/v$version.tar.gz"; then
    rm -f "$tarball"
    fail "Cannot download OpenCASE $version."
  fi
  if ! tar -tzf "$tarball" | awk '/^[^\/]*\/docker-compose\.release\.yml$/ { found = 1 } END { exit !found }'; then
    rm -f "$tarball"
    fail "OpenCASE $version predates this script: install a later release."
  fi
  tar -xzf "$tarball" --strip-components=1 || fail "Cannot extract OpenCASE $version from $tarball."
  rm -f "$tarball"
}

# The folder holds an earlier install.sh install, or nothing: the release must not overwrite other files.
function check_folder() {
  if [[ -f .env ]]; then
    [[ "$(env_value COMPOSE_FILE)" == "$release_compose_file" ]] ||
      fail "$dir/.env was not written by install.sh. Install in a new folder (OPENCASE_DIR)."
  else
    [[ -z "$(ls -A)" ]] || fail "$dir is not empty. Install in a new folder (OPENCASE_DIR)."
  fi
}

# Keycloak keeps its first admin password, so data of an earlier install would refuse a new one.
function check_no_earlier_data() {
  local project volumes
  project="$(basename "$dir" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')"
  volumes="$(docker volume ls -q --filter "label=com.docker.compose.project=$project" | tr '\n' ' ')"
  [[ -z "$volumes" ]] || fail "Docker already has data of a Compose project named $project: ${volumes% }." \
    "Install in a folder with another name (OPENCASE_DIR), or remove those volumes."
}

# Plain HTTP on port 3000, reachable only from this computer.
function local_settings() {
  cat <<EOF
TRAEFIK_CONFIG=traefik/traefik-http.yml
TRAEFIK_PORTS_WEB=127.0.0.1:3000:3000
TRAEFIK_PORTS_ALT=127.0.0.1:8080:8080
KEYCLOAK_SSL_REQUIRED=none
OPENCASE_SCHEME=http
OPENCASE_PORT_SUFFIX=:3000
EOF
}

# HTTPS on port 443 with a Let's Encrypt certificate; port 80 redirects to it.
function https_settings() {
  cat <<EOF
TRAEFIK_CONFIG=traefik/traefik-https.yml
TRAEFIK_PORTS_WEB=443:443
TRAEFIK_PORTS_ALT=80:80
KEYCLOAK_SSL_REQUIRED=external
OPENCASE_SCHEME=https
OPENCASE_PORT_SUFFIX=
ACME_EMAIL=$ACME_EMAIL
EOF
}

# Asks for and checks the settings of a new install, before anything is downloaded.
function ask_settings() {
  ask OPENCASE_HOSTNAME "Domain name of this server, or localhost to try OpenCASE here" localhost
  host="$(printf '%s' "$OPENCASE_HOSTNAME" | tr '[:upper:]' '[:lower:]')"
  [[ "$host" == localhost ]] && return
  [[ "$host" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] ||
    fail "Give a domain name for HTTPS, or localhost: $host"
  ask ACME_EMAIL "Email for Let's Encrypt certificate notices"
  [[ "$ACME_EMAIL" == ?*@?* ]] || fail "Give an email address for Let's Encrypt: $ACME_EMAIL"
  echo "The domain $host must point to this server, with ports 80 and 443 open, for its certificate."
}

# Writes .env for a new install, with a new admin password.
function write_settings() {
  local tls
  if [[ "$host" == localhost ]]; then
    tls="$(local_settings)"
  else
    tls="$(https_settings)"
  fi
  password="$(secret 16)"
  (
    umask 077
    cat >.env <<EOF
# Written by install.sh. docs/env.example describes every setting.
COMPOSE_FILE=$release_compose_file
OPENCASE_VERSION=$version
OPENCASE_HOSTNAME=$host
$tls
# The Keycloak admin, and system-admin@local in OpenCASE.
ADMIN_PASSWORD=$password
# Encrypts the CASE Global credentials OpenCASE stores. Changing it makes them unreadable.
CGE_CREDENTIALS_ENCRYPTION_KEY=$(secret 32)
EOF
  )
}

# Moves an existing install to this release, keeping its settings and data.
function update_settings() {
  echo "Keeping the settings in $dir/.env"
  set_env COMPOSE_FILE "$release_compose_file"
  set_env OPENCASE_VERSION "$version"
}

# Compose prefers exported variables to .env, so it starts without those that .env sets.
function start() {
  local key
  while IFS='=' read -r key _; do
    if [[ "$key" =~ ^[A-Z_][A-Z0-9_]*$ ]]; then unset "$key"; fi
  done <.env
  docker compose up -d --remove-orphans || fail 'OpenCASE did not start: see the messages above.'
}

# Succeeds when $url$1 answers. The editor answers any path, so /health must give the API's own answer.
function responds() {
  if [[ "$1" == /health ]]; then
    curl -fs --max-time 10 ${resolve[@]+"${resolve[@]}"} "$url$1" | grep '"status":"ok"' >/dev/null
  else
    curl -fs --max-time 10 -o /dev/null ${resolve[@]+"${resolve[@]}"} "$url$1"
  fi
}

# Waits until OpenCASE responds and Keycloak shows the editor's sign-in page, which OpenCASE sets up.
function wait_until_ready() {
  local host scheme realm prefix tenant signin path deadline
  local resolve=()
  host="$(env_value OPENCASE_HOSTNAME)"
  scheme="$(env_value OPENCASE_SCHEME)"
  realm="$(env_value KEYCLOAK_REALM)"
  prefix="$(env_value OIDC_CLIENT_ID_PREFIX)"
  tenant="$(env_value DEFAULT_TENANT_ID)"
  url="${scheme:-http}://$host$(env_value OPENCASE_PORT_SUFFIX)"
  # Check through this server even if the domain's DNS points elsewhere.
  [[ "$scheme" != https ]] || resolve=(--resolve "$host:443:127.0.0.1")
  signin="/realms/${realm:-opencase}/protocol/openid-connect/auth?response_type=code&scope=openid"
  signin="$signin&client_id=${prefix:-tenant-}${tenant:-system}&redirect_uri=$url/"
  echo "Waiting for OpenCASE at $url"
  deadline=$((SECONDS + 300))
  for path in /health "$signin" /; do
    until responds "$path"; do
      ((SECONDS < deadline)) || fail "$url$path did not respond in 5 minutes. See: docker compose ps; docker compose logs"
      sleep 5
    done
  done
}

function print_summary() {
  echo
  echo "OpenCASE $version is running at $url"
  if [[ -n "$password" ]]; then
    echo "Sign in as system-admin@local with the password $password"
    echo "It is ADMIN_PASSWORD in $dir/.env, also for the Keycloak admin console ($url/admin/, user admin)."
  fi
  echo "Manage it in $dir with docker compose: ps, logs -f, down, up -d."
  echo "To update: OPENCASE_DIR=$dir bash <(curl -fsSL https://raw.githubusercontent.com/$repo/main/install.sh) [VERSION]"
}

function main() {
  check_prerequisites
  resolve_version "${1:-}"
  mkdir -p "$dir"
  cd "$dir"
  check_folder
  if [[ -f .env ]]; then
    download_release
    update_settings
  else
    check_no_earlier_data
    ask_settings
    download_release
    write_settings
  fi
  start
  wait_until_ready
  print_summary
}

main "$@"
