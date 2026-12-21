FROM node:22-alpine

WORKDIR /app

# better-sqlite3 needs a native build toolchain on Alpine. su-exec: docker/entrypoint.sh.
RUN apk add --no-cache python3 make g++ su-exec

COPY package.json package-lock.json* ./

RUN npm install

COPY . .

RUN npm run build

ENV NODE_ENV=production

ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["node", "dist/main.js"]
