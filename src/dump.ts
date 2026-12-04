import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { Config } from "./config.js";

interface RunOptions {
  env?: NodeJS.ProcessEnv;
  /** Se definido, o stdout do comando é comprimido com gzip e salvo neste arquivo */
  gzipStdoutTo?: string;
}

/** Executa um comando e rejeita se o código de saída for diferente de 0. */
function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      env: { ...process.env, ...opts.env },
      stdio: ["ignore", opts.gzipStdoutTo ? "pipe" : "inherit", "pipe"],
    });

    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
      if (stderr.length > 10_000) stderr = stderr.slice(-10_000);
    });

    const piping = opts.gzipStdoutTo && child.stdout
      ? pipeline(child.stdout, createGzip({ level: 9 }), createWriteStream(opts.gzipStdoutTo))
      : Promise.resolve();
    piping.catch(() => {}); // o erro é tratado no "close", evita unhandled rejection

    child.on("error", (err) =>
      reject(new Error(`Não foi possível executar "${cmd}": ${err.message}`)),
    );

    child.on("close", async (code) => {
      try {
        await piping;
      } catch (err) {
        return reject(err);
      }
      if (code === 0) resolve();
      else reject(new Error(`${cmd} saiu com código ${code}: ${stderr.trim()}`));
    });
  });
}

function timestamp(): string {
  // 2026-12-03_22-31-05
  return new Date()
    .toLocaleString("sv-SE", { timeZone: process.env.TZ || "UTC" })
    .replace(" ", "_")
    .replace(/:/g, "-");
}

export interface DumpResult {
  file: string;
  size: number;
}

/** Gera o dump do banco configurado e retorna o caminho do arquivo. */
export async function createDump(config: Config): Promise<DumpResult> {
  const { db } = config;
  await mkdir(config.localDir, { recursive: true });

  const base = join(config.localDir, `${db.type}_${db.name}_${timestamp()}`);
  const all = db.name === "all";
  let file: string;

  switch (db.type) {
    case "postgres": {
      const env = { PGPASSWORD: db.pass };
      const conn = ["-h", db.host, "-p", String(db.port), "-U", db.user];
      if (all) {
        file = `${base}.sql.gz`;
        await run("pg_dumpall", conn, { env, gzipStdoutTo: file });
      } else {
        // formato custom: já comprimido, restaura com pg_restore
        file = `${base}.dump`;
        await run("pg_dump", [...conn, "-Fc", "-Z", "9", "-f", file, db.name], { env });
      }
      break;
    }

    case "mysql": {
      file = `${base}.sql.gz`;
      await run(
        "mysqldump",
        [
          "-h", db.host,
          "-P", String(db.port),
          "-u", db.user,
          "--single-transaction", "--quick", "--routines", "--triggers", "--events",
          ...(all ? ["--all-databases"] : [db.name]),
        ],
        { env: { MYSQL_PWD: db.pass }, gzipStdoutTo: file },
      );
      break;
    }

    case "mongo": {
      file = `${base}.archive.gz`;
      const args = ["--host", db.host, "--port", String(db.port), `--archive=${file}`, "--gzip"];
      if (db.user) {
        args.push("--username", db.user, "--password", db.pass, "--authenticationDatabase", "admin");
      }
      if (!all) args.push("--db", db.name);
      await run("mongodump", args);
      break;
    }
  }

  const { size } = await stat(file);
  if (size === 0) throw new Error("Arquivo de backup ficou vazio");
  return { file, size };
}
