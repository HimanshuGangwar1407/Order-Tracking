import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Card, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePagePermission } from "@/server/auth/session";
import { getProviders, PLACEHOLDERS, type Channel } from "@/server/notify/providers";
import { EVENT_LABELS, NOTIFY_EVENTS, type NotifyEvent } from "@/server/notify/queue";
import { getAppSettings } from "@/server/settings";
import { RecipientsForm, RuleToggle, TemplateEditor } from "./notification-ui";

export const metadata: Metadata = { title: "Notifications" };

const CHANNELS: Channel[] = ["EMAIL", "SMS", "WHATSAPP"];
const CHANNEL_LABEL: Record<Channel, string> = { EMAIL: "Email", SMS: "SMS", WHATSAPP: "WhatsApp" };
const STATUS_CLASS: Record<string, string> = {
  SENT: "bg-green-50 text-green-700",
  QUEUED: "bg-blue-50 text-blue-700",
  FAILED: "bg-red-50 text-red-700",
  SKIPPED: "bg-slate-100 text-slate-600",
};

function daysAgo(days: number, now = Date.now()): string {
  return new Date(now - days * 86_400_000).toISOString();
}

export default async function NotificationsPage({ searchParams }: PageProps<"/notifications">) {
  await requirePagePermission("settings.manage");
  const sp = await searchParams;
  const tab = sp.tab === "templates" || sp.tab === "log" ? sp.tab : "rules";
  const logStatus = typeof sp.status === "string" && ["SENT", "QUEUED", "FAILED", "SKIPPED"].includes(sp.status) ? sp.status : "";
  const db = await supabaseServer();
  const settings = await getAppSettings();
  const providers = getProviders();
  let logQuery = db.from("notification_outbox").select("id, created_at, sent_at, event, channel, audience, recipient, subject, status, error, shipment:shipments(id, awb, order_no)").order("created_at", { ascending: false }).limit(100);
  if (logStatus) logQuery = logQuery.eq("status", logStatus as "SENT");
  const [{ data: rules }, { data: templates }, { data: log }, { data: counts }] = await Promise.all([
    db.from("notification_rules").select("id, event, channel, audience, is_enabled, internal_recipients"),
    db.from("notification_templates").select("id, event, channel, subject, body, is_active").order("event"),
    logQuery,
    db.from("notification_outbox").select("status").gte("created_at", daysAgo(30)).limit(10000),
  ]);
  const rule = (e: string, c: Channel, a: string) => rules?.find((r) => r.event === e && r.channel === c && r.audience === a);
  const internal = (c: Channel) => rules?.find((r) => r.channel === c && r.audience === "INTERNAL")?.internal_recipients ?? [];
  const tally = new Map<string, number>();
  for (const c of counts ?? []) tally.set(c.status, (tally.get(c.status) ?? 0) + 1);

  return (
    <div className="space-y-6">
      <PageHeader title="Notifications" description="Tell customers and your team about dispatch, out-for-delivery, delivery, delays, failed attempts and returns." />

      <div className="grid gap-3 sm:grid-cols-3">
        {CHANNELS.map((c) => {
          const p = providers[c];
          return (
            <div key={c} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="font-medium text-slate-900">{CHANNEL_LABEL[c]}</p>
                <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", p.configured ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : "bg-slate-100 text-slate-600 ring-slate-500/20")}>
                  {p.configured ? `Connected · ${p.name}` : "Not configured"}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                {p.configured ? "Messages for enabled rules are sent every 5 minutes." : `Needs: ${p.needs.join(", ")}. Until then nothing is sent; messages are logged as skipped.`}
              </p>
            </div>
          );
        })}
      </div>

      <nav className="flex gap-1 border-b border-slate-200 text-sm">
        {[
          ["rules", "Rules"],
          ["templates", "Templates"],
          ["log", `Log (30 days: ${tally.get("SENT") ?? 0} sent, ${tally.get("FAILED") ?? 0} failed, ${tally.get("SKIPPED") ?? 0} skipped)`],
        ].map(([k, label]) => (
          <Link key={k} href={`/notifications?tab=${k}`} className={clsx("-mb-px border-b-2 px-3 py-2 font-medium", tab === k ? "border-brand text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
            {label}
          </Link>
        ))}
      </nav>

      {tab === "rules" ? (
        <div className="space-y-6">
          <Card title="Who gets notified">
            <p className="mb-3 text-sm text-slate-600">Switch on a box to send that message. Customers get it at the email / phone on the shipment; the team at the addresses below. Demo shipments never send.</p>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4 text-left">Event</th>
                    {CHANNELS.map((c) => (
                      <th key={c} colSpan={2} className="px-2 py-2 text-center">
                        {CHANNEL_LABEL[c]}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    <th />
                    {CHANNELS.flatMap((c) => [
                      <th key={`${c}c`} className="px-2 pb-2 text-center font-normal">
                        Customer
                      </th>,
                      <th key={`${c}t`} className="px-2 pb-2 text-center font-normal">
                        Team
                      </th>,
                    ])}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {NOTIFY_EVENTS.map((e) => (
                    <tr key={e}>
                      <td className="py-2 pr-4 text-slate-900">{EVENT_LABELS[e]}</td>
                      {CHANNELS.flatMap((c) =>
                        (["CUSTOMER", "INTERNAL"] as const).map((a) => {
                          const r = rule(e, c, a);
                          return (
                            <td key={`${c}${a}`} className="px-2 py-2 text-center">
                              {r ? <RuleToggle ruleId={r.id} enabled={r.is_enabled} label={`${EVENT_LABELS[e]} · ${CHANNEL_LABEL[c]} · ${a === "CUSTOMER" ? "customer" : "team"}`} warn={!providers[c].configured} /> : null}
                            </td>
                          );
                        }),
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Team recipients">
            <div className="grid gap-4 lg:grid-cols-3">
              {CHANNELS.map((c) => (
                <RecipientsForm key={c} channel={c} label={CHANNEL_LABEL[c]} value={internal(c).join(", ")} placeholder={c === "EMAIL" ? "ops@company.com, owner@company.com" : "+919876543210"} />
              ))}
            </div>
          </Card>
        </div>
      ) : null}

      {tab === "templates" ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Placeholders:{" "}
            {PLACEHOLDERS.map((p) => (
              <code key={p} className="mr-1 rounded bg-slate-100 px-1 text-xs">{`{{${p}}}`}</code>
            ))}
          </p>
          {NOTIFY_EVENTS.map((e) => (
            <Card key={e} title={EVENT_LABELS[e as NotifyEvent]}>
              <div className="grid gap-4 lg:grid-cols-3">
                {CHANNELS.map((c) => {
                  const t = templates?.find((x) => x.event === e && x.channel === c);
                  return t ? <TemplateEditor key={t.id} template={{ id: t.id, channel: c, subject: t.subject ?? "", body: t.body, active: t.is_active }} label={CHANNEL_LABEL[c]} canTest={c === "EMAIL" && providers.EMAIL.configured} /> : null;
                })}
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      {tab === "log" ? (
        <Card title="Notification log (latest 100)">
          <div className="mb-3 flex gap-1 text-xs">
            {["", "SENT", "QUEUED", "FAILED", "SKIPPED"].map((s) => (
              <Link key={s || "all"} href={`/notifications?tab=log${s ? `&status=${s}` : ""}`} className={clsx("rounded px-2 py-1", logStatus === s ? "bg-brand-50 font-medium text-brand-700" : "text-slate-500 hover:bg-slate-100")}>
                {s ? s.charAt(0) + s.slice(1).toLowerCase() : "All"}
              </Link>
            ))}
          </div>
          {log && log.length ? (
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">When</th>
                    <th className="py-2 pr-4">Event</th>
                    <th className="py-2 pr-4">Channel</th>
                    <th className="py-2 pr-4">To</th>
                    <th className="py-2 pr-4">Shipment</th>
                    <th className="py-2 pr-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {log.map((m) => (
                    <tr key={m.id}>
                      <td className="whitespace-nowrap py-2 pr-4 text-xs text-slate-600">{formatDateTime(m.sent_at ?? m.created_at, settings.timezone)}</td>
                      <td className="py-2 pr-4">{EVENT_LABELS[m.event as NotifyEvent] ?? m.event}</td>
                      <td className="py-2 pr-4">
                        {CHANNEL_LABEL[m.channel as Channel]} · {m.audience === "CUSTOMER" ? "customer" : "team"}
                      </td>
                      <td className="py-2 pr-4 text-xs">{m.recipient}</td>
                      <td className="py-2 pr-4">
                        {m.shipment ? (
                          <Link href={`/shipments/${m.shipment.id}`} className="text-brand hover:underline">
                            {m.shipment.awb ?? m.shipment.order_no}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-2 pr-4">
                        <span className={clsx("rounded-full px-2 py-0.5 text-xs", STATUS_CLASS[m.status])}>{m.status.toLowerCase()}</span>
                        {m.error ? <span className="block max-w-xs text-xs text-slate-500 [overflow-wrap:anywhere]">{m.error}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-slate-500">No notifications yet. They appear here when a rule is switched on and a shipment changes status.</p>
          )}
        </Card>
      ) : null}
    </div>
  );
}
