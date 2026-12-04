# ---------- build ----------
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---------- runtime ----------
FROM node:22-alpine

# Ajuste para a MESMA versão (ou maior) do seu servidor Postgres
ARG PG_VERSION=17

RUN apk add --no-cache tzdata \
      postgresql${PG_VERSION}-client \
      mariadb-client \
      mongodb-tools

WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./

VOLUME ["/backups"]
ENTRYPOINT ["node", "dist/index.js"]
CMD ["cron"]
