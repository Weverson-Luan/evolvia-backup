import { Cron } from "croner";
import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { runBackup } from "./backup.js";
import { loadConfig } from "./config.js";
import { formatBytes, log } from "./logger.js";
import { R2Storage } from "./storage.js";

const HELP = `
Uso:
  node dist/index.js cron                  agenda backups (padrão)
  node dist/index.js backup                faz um backup agora
  node dist/index.js list                  lista backups no R2
  node dist/index.js latest                baixa o backup mais recente
  node dist/index.js download <arquivo>    baixa um backup específico
`;

async function startCron(): Promise<void> {
  const config = loadConfig();
  let running = false;

  const job = new Cron(
    config.cronSchedule,
    { timezone: config.timezone, protect: true },
    async () => {
      if (running) return log.warn("Backup anterior ainda em execução, pulando");
      running = true;
      try {
        await runBackup(config);
      } catch {
        // erro já registrado e notificado em runBackup
      } finally {
        running = false;
        log.info(`Próximo backup: ${job.nextRun()?.toLocaleString("pt-BR", { timeZone: config.timezone })}`);
      }
    },
  );

  log.info(`Agendado: "${config.cronSchedule}" (${config.timezone})`);
  log.info(`Próximo backup: ${job.nextRun()?.toLocaleString("pt-BR", { timeZone: config.timezone })}`);

  if (config.runOnStart) await job.trigger();

  const stop = () => {
    log.info("Encerrando...");
    job.stop();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

async function download(storage: R2Storage, localDir: string, key: string): Promise<void> {
  const dir = join(localDir, "restore");
  await mkdir(dir, { recursive: true });
  const dest = join(dir, basename(key));
  await storage.download(key, dest);
  log.info(`Baixado em ${dest}`);
  console.log(`
Para restaurar:
  Postgres (.dump):     pg_restore -h HOST -U USER -d BANCO --clean arquivo.dump
  Postgres (.sql.gz):   gunzip -c arquivo.sql.gz | psql -h HOST -U USER
  MySQL (.sql.gz):      gunzip -c arquivo.sql.gz | mysql -h HOST -u USER -p BANCO
  Mongo (.archive.gz):  mongorestore --gzip --archive=arquivo.archive.gz --drop`);
}

async function main(): Promise<void> {
  const [command = "cron", arg] = process.argv.slice(2);

  switch (command) {
    case "cron":
      return startCron();

    case "backup":
      return runBackup(loadConfig());

    case "list": {
      const config = loadConfig();
      const items = await new R2Storage(config.r2).list();
      if (!items.length) return log.info("Nenhum backup encontrado");
      for (const o of items) {
        console.log(
          `${o.LastModified?.toISOString().slice(0, 19).replace("T", " ")}  ` +
            `${formatBytes(o.Size ?? 0).padStart(9)}  ${basename(o.Key ?? "")}`,
        );
      }
      return;
    }

    case "latest": {
      const config = loadConfig();
      const storage = new R2Storage(config.r2);
      const latest = (await storage.list()).at(-1);
      if (!latest?.Key) throw new Error("Nenhum backup encontrado");
      return download(storage, config.localDir, latest.Key);
    }

    case "download": {
      if (!arg) throw new Error("Informe o nome do arquivo. Use 'list' para ver os disponíveis.");
      const config = loadConfig();
      const storage = new R2Storage(config.r2);
      return download(storage, config.localDir, storage.keyFor(basename(arg)));
    }

    default:
      console.log(HELP);
      process.exitCode = command === "help" || command === "--help" ? 0 : 1;
  }
}

main().catch((err: Error) => {
  log.error(err.message);
  process.exit(1);
});
