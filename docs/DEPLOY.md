# Deploy do evolvia-backup na VPS

O backup roda **dentro da VPS**, num container Docker conectado à mesma rede do Postgres do
evolvia-backend. Assim o banco nunca precisa ser exposto para fora.

```
push na main ─► CI (typecheck + build) ─► imagem no GHCR ─► SSH na VPS ─► scripts/deploy.sh
                                                                         ├─ pg_isready (testa o banco)
                                                                         ├─ list (testa o R2)
                                                                         └─ docker compose up -d
```

---

## 1. Secrets do GitHub

Repositório → **Settings → Secrets and variables → Actions**.

Crie também o environment **production** em **Settings → Environments**. O job de deploy usa esse
environment, então os secrets podem ficar nele ou no repositório.

| Secret | Obrigatório | Onde pegar |
|---|---|---|
| `VPS_HOST` | sim | IP ou domínio da VPS. É o **mesmo valor** já usado no repositório do evolvia-backend. |
| `VPS_USER` | sim | Usuário SSH da VPS (ex.: `root` ou `deploy`). O mesmo do backend. |
| `VPS_SSH_KEY` | sim | Chave **privada** SSH, com `-----BEGIN ... KEY-----` e `-----END ... KEY-----`. Pode ser a mesma do backend. Para gerar uma nova, veja a seção 1.1. |
| `VPS_SSH_PORT` | não | Porta SSH, se não for a `22`. |
| `APP_DIR` | não | Pasta do projeto na VPS. Padrão: `/opt/workspace/evolvia-backup`. |
| `VPS_GHCR_TOKEN` | não | PAT do GitHub com escopo `read:packages`. Sem ele, o deploy usa o `GITHUB_TOKEN` temporário da execução, que já basta. |
| `DISCORD_WEBHOOK_URL` | não | Discord → Configurações do canal → Integrações → Webhooks → Novo webhook → Copiar URL. |

> GitHub não deixa ler secrets já salvos. Se não tiver os valores do backend guardados em
> outro lugar, gere uma chave nova (1.1) e pegue host e usuário com quem administra a VPS.

### 1.1 Gerar uma chave SSH só para o deploy

No seu computador:

```bash
ssh-keygen -t ed25519 -C "github-actions-evolvia-backup" -f ~/.ssh/evolvia_backup_deploy -N ""
ssh-copy-id -i ~/.ssh/evolvia_backup_deploy.pub USUARIO@IP_DA_VPS
cat ~/.ssh/evolvia_backup_deploy        # conteúdo inteiro → secret VPS_SSH_KEY
```

---

## 2. Preparar a VPS (uma vez só)

```bash
ssh USUARIO@IP_DA_VPS

# 1) Descubra a rede Docker e o container do Postgres do backend
docker network ls | grep -i kinder           # esperado: kinder-backend_internal
docker ps --format '{{.Names}}' | grep -i postgres

# 2) Clone o projeto
sudo mkdir -p /opt/workspace && sudo chown "$USER" /opt/workspace
cd /opt/workspace
git clone -b main https://github.com/Weverson-Luan/evolvia-backup.git
cd evolvia-backup

# 3) Crie o .env de produção
cp .env.production.example .env.production
chmod 600 .env.production
nano .env.production
```

> **Repositório privado?** O `git clone` e o `git pull` do deploy precisam de acesso. A forma
> mais simples é uma **deploy key**: na VPS, `ssh-keygen -t ed25519 -f ~/.ssh/evolvia_backup_repo -N ""`.
> Depois, no GitHub, abra **Settings → Deploy keys → Add deploy key** e cole o `.pub`, só leitura.
> Por fim, clone com `git@github.com:Weverson-Luan/evolvia-backup.git`. Configure o `~/.ssh/config`
> para usar essa chave.

---

## 3. Variáveis do `.env.production` (na VPS)

| Variável | Onde pegar |
|---|---|
| `DB_HOST` | `postgres`, o nome do serviço no compose do backend. Não use `localhost`. |
| `DB_PORT` | `5432`, a porta interna do container. A `15435` é só a porta publicada no host. |
| `DB_NAME` | `POSTGRES_DB` em `/opt/workspace/kinder-backend/.env.production`. Veja com `grep POSTGRES_ /opt/workspace/kinder-backend/.env.production`. |
| `DB_USER` | `POSTGRES_USER`, no mesmo arquivo. |
| `DB_PASS` | `POSTGRES_PASSWORD`, no mesmo arquivo. |
| `DB_DOCKER_NETWORK` | Saída de `docker network ls` (passo 2.1). Padrão: `kinder-backend_internal`. |
| `R2_ACCOUNT_ID` | Cloudflare → **R2** → coluna da direita, **Account ID**. Também aparece na URL `dash.cloudflare.com/<ACCOUNT_ID>/r2`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Cloudflare → **R2 → Manage R2 API Tokens → Create API Token**. Escolha a permissão **Object Read & Write** e restrinja ao bucket `backups`. O secret aparece **uma vez só**. Pode reaproveitar o token do `.env` local. |
| `R2_BUCKET` | Nome do bucket: `backups`. |
| `R2_PREFIX` | Pasta no bucket. Use `evolvia-producao/db` para não misturar com o `teste-local/db`. |
| `NOTIFY_WEBHOOK_URL` | Webhook do Discord, criado como na tabela da seção 1. Avisa quando um backup falha. |
| `BACKUP_IMAGE` | Pode deixar como está. O deploy sobrescreve com a tag do commit. |

---

## 4. Primeiro deploy

1. Faça push na `main` (ou abra **Actions → Deploy to Production → Run workflow**).
2. Marque **"Fazer um backup logo após o deploy"** para validar tudo de ponta a ponta.
3. Confira no R2 se apareceu o arquivo em `backups/evolvia-producao/db/`.

> Se a imagem no GHCR ficar privada e o `docker pull` falhar, crie o secret `VPS_GHCR_TOKEN`.
> A alternativa é abrir **GitHub → seu perfil → Packages → evolvia-backup → Package settings** e
> dar acesso ao repositório.

---

## 5. Comandos úteis na VPS

> Guia completo do dia a dia (conferir, rodar, baixar, restaurar): [OPERACAO.md](OPERACAO.md)

```bash
cd /opt/workspace/evolvia-backup
DC="docker compose -f docker-compose.prod.yml --env-file .env.production"

$DC logs -f db-backup                                  # acompanhar
docker exec evolvia-db-backup node dist/index.js backup  # backup agora
$DC run --rm db-backup list                            # listar backups no R2
$DC run --rm db-backup latest                          # baixar o mais recente para ./backups/restore
./scripts/deploy.sh                                    # redeploy manual (usa BACKUP_IMAGE do .env.production)
```

### Restaurar no Postgres do backend

```bash
docker cp backups/restore/ARQUIVO.dump kinder-backend-postgres-1:/tmp/restore.dump
docker exec -it kinder-backend-postgres-1 \
  pg_restore -U kinder -d kinder_therapy --clean --if-exists /tmp/restore.dump
```

Confira o nome real do container com `docker ps`.

> A imagem é construída com `PG_VERSION=16` (em `.github/workflows/deploy.yml`), a mesma versão do
> `postgres:16` do backend. Se o Postgres for atualizado, suba esse valor junto. Um dump de um
> `pg_dump` mais novo não é lido por um `pg_restore` mais antigo.
