/** F9: tells staff outside the app when a shelf needs restocking or has a new issue. */
import "server-only";

export type AlertEvent = {
  shelfId: string;
  /** "Shelf" or "Shelf · Zone" when the event is about one of several zones. */
  title: string;
} & (
  | { severity: "Low" | "Empty"; percentOfFull: number | null }
  | { issue: string }
);

const TIMEOUT_MS = 5000;

export function alertMessage(event: AlertEvent, origin: string): string {
  const link = `${origin}/shelves/${event.shelfId}`;
  if ("issue" in event)
    return `ShelfSense: ${event.title}: ${event.issue}. ${link}`;
  const level =
    event.percentOfFull === null ? "" : ` (${event.percentOfFull}% of full)`;
  return `ShelfSense: ${event.title} is ${event.severity}${level}. ${link}`;
}

/** Plain https, or http on this machine for local testing. */
function allowedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    );
  } catch {
    return false;
  }
}

type Env = Record<string, string | undefined>;
type Channel = { name: string; send: (text: string) => Promise<Response> };

function channels(env: Env): Channel[] {
  const post = (url: string, body: object) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  const found: Channel[] = [];
  const webhook = env.ALERT_WEBHOOK_URL;
  if (webhook) {
    if (allowedUrl(webhook))
      // Slack and Google Chat read `text`, Discord reads `content`.
      found.push({
        name: "webhook",
        send: (text) => post(webhook, { text, content: text }),
      });
    else console.error("ALERT_WEBHOOK_URL must be an https URL; not sending.");
  }
  const token = env.TELEGRAM_BOT_TOKEN,
    chat = env.TELEGRAM_CHAT_ID;
  if (token && chat)
    found.push({
      name: "Telegram",
      send: (text) =>
        post(`https://api.telegram.org/bot${token}/sendMessage`, {
          chat_id: chat,
          text,
        }),
    });
  return found;
}

/** Never throws: a chat outage must not affect stock checks. */
export async function sendAlerts(
  events: readonly AlertEvent[],
  origin: string,
  env: Env = process.env,
): Promise<void> {
  if (!events.length) return;
  const targets = channels(env);
  for (const event of events) {
    const text = alertMessage(event, origin);
    await Promise.all(
      targets.map(async (channel) => {
        try {
          const response = await channel.send(text);
          if (!response.ok)
            console.error(
              `Alert message to ${channel.name} failed: HTTP ${response.status}`,
            );
        } catch (e) {
          console.error(
            `Alert message to ${channel.name} failed: ${(e as Error).name}`,
          );
        }
      }),
    );
  }
}
