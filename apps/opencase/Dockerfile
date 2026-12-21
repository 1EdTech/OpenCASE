FROM node:22-alpine

WORKDIR /app

# su-exec: docker/entrypoint.sh.
RUN apk add --no-cache su-exec

COPY package.json package-lock.json* ./

RUN npm install

COPY . .

RUN npm run build

ENV NODE_ENV=production

ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["node", "dist/main.js"]
