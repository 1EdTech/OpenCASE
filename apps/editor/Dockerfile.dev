# Development Dockerfile for the CASE Editor
# Runs Vite dev server with hot-reload support

FROM node:22-alpine

WORKDIR /app

# Install dependencies first (better layer caching)
COPY package.json package-lock.json* ./

RUN npm install

# Copy source files (will be overridden by volume mounts in dev)
COPY . .

# Expose Vite dev server port
EXPOSE 5173

# Re-run npm install on start so the persistent editor_node_modules volume
# picks up dependency changes (e.g. better-auth) without requiring `down -v`.
# --host 0.0.0.0 allows access from outside the container.
CMD ["sh", "-c", "npm install && npm run dev -- --host 0.0.0.0 --strictPort"]
