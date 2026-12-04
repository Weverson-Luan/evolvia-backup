# Operação do dia a dia — evolvia-backup

Guia rápido para conferir, rodar e restaurar backups em produção.
Para instalar e fazer o deploy, veja [DEPLOY.md](DEPLOY.md).

## Como funciona

O backup é um container que fica **sempre ligado** na VPS (`evolvia-db-backup`) e na maior parte
do tempo só espera. Funciona como um despertador:

```
container evolvia-db-backup (sempre rodando)
   │
   └─ todo dia às 03:00 (horário de Brasília) ──► 1. pg_dump do banco kinder_therapy
                                                  2. salva em /opt/workspace/evolvia-backup/backups/
                                                  3. envia para o R2 (backups/evolvia-producao/db/)
                                                  4. confere se o tamanho no R2 bate com o original
                                                  5. apaga cópias antigas: > 3 dias na VPS, > 30 dias no R2
                                                  6. se falhar → avisa no Discord
```

Ele acessa o banco pela rede interna do Docker (`postgres:5432`), sem passar pela internet. O banco
continua inacessível de fora.

Horário, retenção e notificações ficam no `.env.production` da VPS: `CRON_SCHEDULE`,
`LOCAL_RETENTION_DAYS`, `REMOTE_RETENTION_DAYS`, `NOTIFY_WEBHOOK_URL` e `NOTIFY_ON_SUCCESS`.

---

## Acessar a VPS

```bash
ssh luandev@2.25.116.199
cd /opt/workspace/evolvia-backup
```

---

## Conferir se está rodando

### 1. O container está de pé?

```bash
docker ps --filter name=evolvia-db-backup
```

A coluna STATUS deve mostrar `Up X hours`. Se mostrar `Restarting`, tem algum problema: veja os logs.

### 2. Quando é o próximo backup e como foram os anteriores?

```bash
docker logs evolvia-db-backup --tail 30
```

Na saída, procure:

- `Agendado: "0 3 * * *"` e `Próximo backup: ...`: o despertador está armado.
- `Backup concluído em Xs`: um backup terminou certo.
- `ERRO` ou `falhou`: algo deu errado.

Para acompanhar ao vivo (sair com Ctrl+C):

```bash
docker logs -f evolvia-db-backup
```

### 3. Quais backups existem no R2?

```bash
docker exec evolvia-db-backup node dist/index.js list
```

Mostra data, tamanho e nome de cada arquivo salvo.

### 4. Quais backups estão na VPS?

```bash
ls -lh backups/
```

---

## Fazer um backup agora

Para não esperar as 03:00:

```bash
docker exec evolvia-db-backup node dist/index.js backup
```

A saída esperada:

```
Iniciando backup (postgres/kinder_therapy @ postgres:5432)
Dump criado: postgres_kinder_therapy_AAAA-MM-DD_HH-MM-SS.dump (X MB)
Enviado e verificado: r2://backups/evolvia-producao/db/...
Backup concluído em Xs
```

Também dá para rodar pelo GitHub: **Actions → Deploy to Production → Run workflow**, marcando
**"Fazer um backup logo após o deploy"**.

---

## Baixar um backup do R2

```bash
# o mais recente
docker exec evolvia-db-backup node dist/index.js latest

# um específico (pegue o nome com o comando "list")
docker exec evolvia-db-backup node dist/index.js download postgres_kinder_therapy_AAAA-MM-DD_HH-MM-SS.dump
```

O arquivo vai para `backups/restore/`.

---

## Restaurar no banco de produção

> ⚠️ **Cuidado:** o `--clean` apaga os dados atuais do banco antes de restaurar. Faça um backup
> novo antes (`node dist/index.js backup`) para ter como voltar.

```bash
# 1) nome do container do Postgres
docker ps --format '{{.Names}}' | grep postgres     # ex.: kinder-backend-postgres-1

# 2) copiar o dump para dentro dele
docker cp backups/restore/ARQUIVO.dump kinder-backend-postgres-1:/tmp/restore.dump

# 3) restaurar
docker exec -it kinder-backend-postgres-1 \
  pg_restore -U kinder -d kinder_therapy --clean --if-exists /tmp/restore.dump

# 4) apagar a cópia temporária
docker exec kinder-backend-postgres-1 rm /tmp/restore.dump
```

---

## Mudar configurações

Depois de editar o `.env.production`, recrie o container:

```bash
nano .env.production
docker compose -f docker-compose.prod.yml --env-file .env.production up -d
```

---

## No dia a dia

Você não precisa entrar na VPS. Os pontos de controle são:

- **Discord:** se um backup falhar, chega mensagem, desde que `NOTIFY_WEBHOOK_URL` esteja
  preenchido. Com `NOTIFY_ON_SUCCESS=true`, chega aviso todo dia, e aí dá para notar quando ele some.
- **Cloudflare R2:** abra **bucket `backups` → `evolvia-producao/db/`**. Deve ter um arquivo
  novo por dia.

---

## Problemas comuns

| Sintoma | O que fazer |
|---|---|
| Container em `Restarting` | `docker logs evolvia-db-backup --tail 50`. Normalmente é uma variável faltando no `.env.production`. |
| `connection refused` / `could not translate host name "postgres"` | O Postgres do backend caiu, ou a rede mudou. Confira com `docker ps` e `docker network ls` e o `DB_DOCKER_NETWORK`. |
| `password authentication failed` | `DB_USER`/`DB_PASS` diferentes do `.env.production` do backend. |
| Erro de acesso no R2 (`AccessDenied`, `InvalidAccessKeyId`) | Token do R2 revogado ou expirado. Gere outro no Cloudflare e atualize o `.env.production`. |
| `server version mismatch` no `pg_dump` | O Postgres foi atualizado. Suba o `PG_VERSION` em `.github/workflows/deploy.yml` e faça um novo deploy. |
