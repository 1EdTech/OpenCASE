#!/bin/sh
# Runs the API as the node user, not as root. First it gives the node user each file in the data folder that
# the node user does not own: the folder that Docker makes for the bind mount, files from earlier images, which
# ran the API as root, and files that a restore put there.
set -eu
data=/app/data
mkdir -p "$data"
find "$data" \( ! -user node -o ! -group node \) -exec chown -h node:node {} +
exec su-exec node "$@"
