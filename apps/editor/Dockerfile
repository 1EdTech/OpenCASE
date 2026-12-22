# Production image for the CASE Editor: the static build, served by nginx.
# It reads its settings from OPENCASE_* variables when the container starts (docker/runtime-config.sh).
# For hot reload, docker-compose.dev.yml runs the Vite dev server from Dockerfile.dev instead.

# The static build is the same for every platform, so build it on the builder's own.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./

RUN npm ci

COPY . .

RUN npm run build

FROM nginx:1.28-alpine

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
# nginx runs the scripts in /docker-entrypoint.d/ before it starts, and does not start if one fails.
COPY --chmod=755 docker/runtime-config.sh /docker-entrypoint.d/40-opencase-runtime-config.sh
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 5173
