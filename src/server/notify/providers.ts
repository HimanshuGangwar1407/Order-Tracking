/**
 * Notification providers. Email is sent through Resend when RESEND_API_KEY and EMAIL_FROM are set.
 * SMS and WhatsApp use the same interface and stay "Not configured" until a provider is plugged
 * in (add a class implementing MessageProvider below and return it from getProviders()).
 * Nothing is ever sent when a provider isn't configured: messages are logged as SKIPPED.
 */
export type Channel = "EMAIL" | "SMS" | "WHATSAPP";

export interface OutgoingMessage {
  to: string;
  subject?: string | null;
  text: string;
  html?: string;
  attachments?: { filename: string; content: Uint8Array | string; contentType?: string }[];
}

export interface SendResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface MessageProvider {
  channel: Channel;
  name: string;
  configured: boolean;
  /** Env variable names needed (shown on the Notifications page; never values). */
  needs: string[];
  send(message: OutgoingMessage): Promise<SendResult>;
}

class ResendEmail implements MessageProvider {
  channel = "EMAIL" as const;
  name = "Resend";
  needs = ["RESEND_API_KEY", "EMAIL_FROM"];
  constructor(
    private apiKey: string | undefined,
    private from: string | undefined,
    private fetchFn: typeof fetch = fetch,
  ) {}
  get configured() {
    return Boolean(this.apiKey && this.from);
  }
  async send(m: OutgoingMessage): Promise<SendResult> {
    if (!this.configured) return { ok: false, error: "Email is not configured (RESEND_API_KEY, EMAIL_FROM)" };
    try {
      const res = await this.fetchFn("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: this.from,
          to: [m.to],
          subject: m.subject ?? "(no subject)",
          text: m.text,
          ...(m.html ? { html: m.html } : {}),
          ...(m.attachments?.length
            ? { attachments: m.attachments.map((a) => ({ filename: a.filename, content: typeof a.content === "string" ? Buffer.from(a.content).toString("base64") : Buffer.from(a.content).toString("base64") })) }
            : {}),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (!res.ok) return { ok: false, error: `Resend ${res.status}: ${body.message ?? body.name ?? "error"}` };
      return { ok: true, id: body.id };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
}

/** Placeholder until an SMS / WhatsApp provider is chosen: never sends, always "Not configured". */
class NotConfigured implements MessageProvider {
  configured = false;
  constructor(
    public channel: Channel,
    public name: string,
    public needs: string[],
  ) {}
  async send(): Promise<SendResult> {
    return { ok: false, error: `${this.channel === "SMS" ? "SMS" : "WhatsApp"} is not configured yet` };
  }
}

export function getProviders(env: NodeJS.ProcessEnv = process.env, fetchFn?: typeof fetch): Record<Channel, MessageProvider> {
  return {
    EMAIL: new ResendEmail(env.RESEND_API_KEY, env.EMAIL_FROM, fetchFn),
    SMS: new NotConfigured("SMS", "SMS provider", ["SMS provider (e.g. MSG91, Twilio): add its adapter in src/server/notify/providers.ts"]),
    WHATSAPP: new NotConfigured("WHATSAPP", "WhatsApp Business API", ["WhatsApp provider (e.g. Meta Cloud API, Gupshup): add its adapter in src/server/notify/providers.ts"]),
  };
}

/** {{placeholder}} substitution; unknown placeholders become empty. */
export function renderTemplate(template: string, values: Record<string, string | null | undefined>): string {
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_, k: string) => values[k] ?? "");
}

export const PLACEHOLDERS = ["customer_name", "order_no", "awb", "courier", "status", "edd", "location", "tracking_url", "company_name"] as const;
