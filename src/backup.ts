/**
 * IMPORTS
 */
import { readdir, rm, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { basename, join } from "node:path";

import { createDump } from "./dump.js";
import { formatBytes, log } from "./logger.js";

import { notify } from "./notify.js";
import { R2Storage } from "./storage.js";

// typings
import type { Config } from "./config.js";

async function cleanLocal(dir: string, days: number): Promise<number> {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  let removed = 0;
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    const info = await stat(path);
    if (info.isFile() && info.mtimeMs < cutoff) {
      await rm(path);
      removed++;
    }
  }
  return removed;
}

/** Faz o ciclo completo: dump -> upload -> verificação -> limpeza. */
export async function runBackup(config: Config): Promise<void> {
  const { db } = config;
  const label = `${db.type}/${db.name}`;
  const started = Date.now();

  try {
    log.info(`Iniciando backup (${label} @ ${db.host}:${db.port})`);

    const { file, size } = await createDump(config);
    log.info(`Dump criado: ${basename(file)} (${formatBytes(size)})`);

    const storage = new R2Storage(config.r2);
    const key = await storage.upload(file, size);
    log.info(`Enviado e verificado: r2://${config.r2.bucket}/${key}`);

    const localRemoved = await cleanLocal(config.localDir, config.localRetentionDays);
    try {
      const remoteRemoved = await storage.deleteOlderThan(config.remoteRetentionDays);
      log.info(`Limpeza: ${localRemoved} local, ${remoteRemoved} no R2`);
    } catch (err) {
      log.warn(`Limpeza remota falhou: ${(err as Error).message}`);
    }

    const secs = ((Date.now() - started) / 1000).toFixed(1);
    log.info(`Backup concluído em ${secs}s`);
    if (config.notify.onSuccess) {
      await notify(config.notify.webhookUrl, `✅ Backup ${label} OK (${formatBytes(size)}, ${secs}s)`);
    }
  } catch (err) {
    const msg = (err as Error).message;
    log.error(msg);
    await notify(config.notify.webhookUrl, `❌ Backup ${label} falhou em ${hostname()}: ${msg}`);
    throw err;
  }
}
