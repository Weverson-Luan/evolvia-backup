export type DbType = "postgres" | "mysql" | "mongo";

export interface Config {
  db: {
    type: DbType;
    host: string;
    port: number;
    name: string; // "all" = todos os bancos
    user: string;
    pass: string;
  };
  r2: {
    accountId: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucket: string;
    prefix: string;
  };
  cronSchedule: string;
  timezone: string;
  runOnStart: boolean;
  localDir: string;
  localRetentionDays: number;
  remoteRetentionDays: number;
  notify: {
    webhookUrl?: string;
    onSuccess: boolean;
  };
}

const DEFAULT_PORTS: Record<DbType, number> = {
  postgres: 5432,
  mysql: 3306,
  mongo: 27017,
};

const DEFAULT_USERS: Record<DbType, string> = {
  postgres: "postgres",
  mysql: "root",
  mongo: "",
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  return value;
}

function optional(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n) || n < 0) throw new Error(`${name} precisa ser um número >= 0`);
  return n;
}

function bool(name: string, fallback = false): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  return ["true", "1", "yes", "sim"].includes(raw);
}

export function loadConfig(): Config {
  const type = optional("DB_TYPE", "postgres") as DbType;
  if (!(type in DEFAULT_PORTS)) {
    throw new Error(`DB_TYPE inválido: ${type} (use postgres, mysql ou mongo)`);
  }

  return {
    db: {
      type,
      host: optional("DB_HOST", "localhost"),
      port: int("DB_PORT", DEFAULT_PORTS[type]),
      name: required("DB_NAME"),
      user: optional("DB_USER", DEFAULT_USERS[type]),
      pass: optional("DB_PASS"),
    },
    r2: {
      accountId: required("R2_ACCOUNT_ID"),
      accessKeyId: required("R2_ACCESS_KEY_ID"),
      secretAccessKey: required("R2_SECRET_ACCESS_KEY"),
      bucket: required("R2_BUCKET"),
      prefix: optional("R2_PREFIX", "db").replace(/^\/+|\/+$/g, ""),
    },
    cronSchedule: optional("CRON_SCHEDULE", "0 3 * * *"),
    timezone: optional("TZ", "America/Sao_Paulo"),
    runOnStart: bool("RUN_ON_START"),
    localDir: optional("LOCAL_DIR", "/backups"),
    localRetentionDays: int("LOCAL_RETENTION_DAYS", 3),
    remoteRetentionDays: int("REMOTE_RETENTION_DAYS", 30),
    notify: {
      webhookUrl: optional("NOTIFY_WEBHOOK_URL") || undefined,
      onSuccess: bool("NOTIFY_ON_SUCCESS"),
    },
  };
}
