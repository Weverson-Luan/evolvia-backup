# db-backup-r2 (TypeScript)

Serviço em Node.js + TypeScript que faz backup automático do banco de dados da VPS e envia para o **Cloudflare R2**.

- Suporta **PostgreSQL**, **MySQL/MariaDB** e **MongoDB**
- Agendamento com cron (padrão: todo dia às 03:00, horário de Brasília)
- Upload multipart (aguenta arquivos grandes) e conferência do tamanho no R2
- Apaga backups antigos (local e no R2)
- Notificação opcional por webhook (Discord/Slack)
- Comandos para listar e baixar backups

## Estrutura

```
src/
  index.ts     CLI: cron | backup | list | latest | download
  config.ts    lê e valida as variáveis de ambiente
  dump.ts      roda pg_dump / mysqldump / mongodump e comprime
  storage.ts   cliente do R2 (SDK S3): upload, listagem, limpeza, download
  backup.ts    fluxo completo: dump -> upload -> verificação -> limpeza
  notify.ts    webhook Discord/Slack
  logger.ts    logs com data/hora
```

## 1. Preparar o R2

No painel da Cloudflare:

1. **R2 → Create bucket** (ex.: `backups`)
2. **R2 → Manage API Tokens → Create API Token** com permissão *Object Read & Write*
3. Anote **Account ID**, **Access Key ID** e **Secret Access Key**

## 2. Rodar na VPS com Docker (recomendado)

> **Produção do Evolvia:** o deploy é automático via GitHub Actions. Veja [docs/DEPLOY.md](docs/DEPLOY.md). Operação do dia a dia: [docs/OPERACAO.md](docs/OPERACAO.md).


```bash
git clone https://github.com/SEU_USUARIO/db-backup-r2.git
cd db-backup-r2
cp .env.example .env && chmod 600 .env
nano .env
docker compose up -d --build
```

Comandos úteis:

```bash
docker compose run --rm db-backup backup     # backup agora
docker compose run --rm db-backup list       # lista backups no R2
docker compose run --rm db-backup latest     # baixa o mais recente para ./backups/restore
docker compose logs -f                       # acompanha os logs
```

## 3. Rodar localmente (desenvolvimento)

Você precisa do client do banco instalado (`pg_dump`, `mysqldump` ou `mongodump`).

```bash
npm install
cp .env.example .env    # ajuste LOCAL_DIR=./backups para rodar fora do Docker
npm run dev -- backup   # roda direto do TypeScript com tsx
npm run build && npm start
```

## Restaurar

| Banco | Comando |
|---|---|
| Postgres (`.dump`) | `pg_restore -h HOST -U USER -d BANCO --clean arquivo.dump` |
| Postgres (`.sql.gz`) | `gunzip -c arquivo.sql.gz \| psql -h HOST -U USER` |
| MySQL | `gunzip -c arquivo.sql.gz \| mysql -h HOST -u USER -p BANCO` |
| Mongo | `mongorestore --gzip --archive=arquivo.archive.gz --drop` |

## Banco rodando em Docker

Remova `network_mode: host` do `docker-compose.yml`, coloque o serviço na mesma rede do banco e use `DB_HOST=<nome_do_container>`:

```yaml
    networks: [minha_rede]
networks:
  minha_rede:
    external: true
```

## Observação sobre o Postgres

O `pg_dump` precisa ser da **mesma versão ou mais nova** que o servidor. Ajuste `PG_VERSION` no `.env` (ex.: `16`) e rode `docker compose build` de novo.
