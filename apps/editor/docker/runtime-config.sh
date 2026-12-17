#!/bin/sh
# Writes the editor's settings to runtime-config.js, which index.html loads before the app. A static build
# cannot read the environment, so the production image runs this when its container starts. The Vite dev
# server serves the same file from the same variables (vite.config.ts).
set -eu

newline='
'

# Prints the variable named $1, or the default $2. Fails if both are empty.
setting() {
  value="$(printenv "$1" || true)"
  value="${value:-$2}"
  if [ -z "$value" ]; then
    echo "Set $1 for the OpenCASE editor." >&2
    return 1
  fi
  # The value goes in a JavaScript string.
  case "$value" in
    *'"'* | *'\'* | *"$newline"*)
      echo "$1 must not contain a double quote, backslash or line break." >&2
      return 1
      ;;
  esac
  printf '%s' "$value"
}

base_url="$(setting OPENCASE_BASE_URL '')"
authority="$(setting OPENCASE_OIDC_AUTHORITY '')"
client_id_prefix="$(setting OPENCASE_OIDC_CLIENT_ID_PREFIX tenant-)"
tenant="$(setting OPENCASE_DEFAULT_TENANT_ID system)"

cat >/usr/share/nginx/html/runtime-config.js <<EOF
window.OPENCASE_CONFIG = Object.freeze({
  opencaseBaseUrl: "$base_url",
  oidcAuthority: "$authority",
  oidcClientIdPrefix: "$client_id_prefix",
  defaultTenantId: "$tenant",
});
EOF
