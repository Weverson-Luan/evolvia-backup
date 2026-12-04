#!/usr/bin/env bash
# Deploy do evolvia-backup na VPS (chamado pelo GitHub Actions ou manualmente).
# Tutorial: docs/DEPLOY.md
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/workspace/evolvia-backup}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-main}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-.env.production}"
RUN_BACKUP_NOW="${RUN_BACKUP_NOW:-false}"

cd "${APP_DIR}"

if [ -d .git ]; then
  git fetch origin "${DEPLOY_BRANCH}"
  git checkout "${DEPLOY_BRANCH}"
  git pull --ff-only origin "${DEPLOY_BRANCH}"
fi

if [ ! -f "${ENV_FILE}" ]; then
  echo "Missing ${ENV_FILE} in ${APP_DIR}"
  exit 1
fi

# Lê uma variável do .env.production sem dar "source" no arquivo inteiro
read_env_var() {
  grep -E "^$1=" "${ENV_FILE}" | tail -n 1 | cut -d '=' -f 2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true
}

BACKUP_IMAGE="${BACKUP_IMAGE:-$(read_env_var BACKUP_IMAGE)}"
DB_DOCKER_NETWORK="$(read_env_var DB_DOCKER_NETWORK)"
DB_DOCKER_NETWORK="${DB_DOCKER_NETWORK:-kinder-backend_internal}"
DB_HOST="$(read_env_var DB_HOST)"
DB_HOST="${DB_HOST:-postgres}"
DB_PORT="$(read_env_var DB_PORT)"
DB_PORT="${DB_PORT:-5432}"

if [ -z "${BACKUP_IMAGE}" ]; then
  echo "BACKUP_IMAGE não definido (env ou ${ENV_FILE})"
  exit 1
fi

export BACKUP_IMAGE

if ! docker network inspect "${DB_DOCKER_NETWORK}" >/dev/null 2>&1; then
  echo "Rede Docker '${DB_DOCKER_NETWORK}' não existe. O Postgres do backend está rodando?"
  echo "Veja as redes com: docker network ls  (e ajuste DB_DOCKER_NETWORK no ${ENV_FILE})"
  exit 1
fi

mkdir -p backups

DC=(docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}")

if [ -n "${GHCR_TOKEN:-}" ]; then
  echo "${GHCR_TOKEN}" | docker login "${REGISTRY:-ghcr.io}" \
    --username "${GHCR_USERNAME:-github}" \
    --password-stdin
fi

echo "[deploy] Pulling image ${BACKUP_IMAGE}"
docker pull "${BACKUP_IMAGE}"

echo "[deploy] Checking database connectivity (${DB_HOST}:${DB_PORT} via ${DB_DOCKER_NETWORK})"
"${DC[@]}" run --rm --no-deps --entrypoint pg_isready db-backup -h "${DB_HOST}" -p "${DB_PORT}" -t 10

echo "[deploy] Checking R2 credentials"
"${DC[@]}" run --rm --no-deps db-backup list

echo "[deploy] Updating db-backup"
"${DC[@]}" up -d db-backup

echo "[deploy] Waiting for container to stay up"
sleep 10
STATUS="$(docker inspect -f '{{.State.Status}}' evolvia-db-backup 2>/dev/null || echo missing)"
RESTARTS="$(docker inspect -f '{{.RestartCount}}' evolvia-db-backup 2>/dev/null || echo 0)"

if [ "${STATUS}" != "running" ] || [ "${RESTARTS}" != "0" ]; then
  echo "[deploy] Container não está saudável (status=${STATUS}, restarts=${RESTARTS})"
  "${DC[@]}" logs --tail=100 db-backup || true
  exit 1
fi

"${DC[@]}" logs --tail=20 db-backup

if [ "${RUN_BACKUP_NOW}" = "true" ]; then
  echo "[deploy] Running backup now"
  docker exec evolvia-db-backup node dist/index.js backup
fi

echo "[deploy] Pruning old images"
docker image prune -f >/dev/null || true

echo "[deploy] Done: ${BACKUP_IMAGE}"
