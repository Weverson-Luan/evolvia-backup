import { log } from "./logger.js";

/** Envia mensagem para um webhook do Discord ou Slack (se configurado). */
export async function notify(webhookUrl: string | undefined, message: string): Promise<void> {
  if (!webhookUrl) return;
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Discord usa "content", Slack usa "text"
      body: JSON.stringify({ content: message, text: message }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) log.warn(`Webhook respondeu ${res.status}`);
  } catch (err) {
    log.warn(`Falha ao enviar notificação: ${(err as Error).message}`);
  }
}
