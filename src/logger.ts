function ts(): string {
  return new Date().toLocaleString("sv-SE", { timeZone: process.env.TZ || "UTC" });
}

export const log = {
  info: (msg: string) => console.log(`[${ts()}] ${msg}`),
  warn: (msg: string) => console.warn(`[${ts()}] AVISO: ${msg}`),
  error: (msg: string) => console.error(`[${ts()}] ERRO: ${msg}`),
};

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let value = bytes;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
