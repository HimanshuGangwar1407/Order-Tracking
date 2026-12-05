import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Card, PageHeader } from "@/components/ui";
import { fmt } from "@/lib/analytics-format";
import { can } from "@/lib/permissions";
import { carriedBy } from "@/lib/couriers/carrier";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requirePagePermission } from "@/server/auth/session";
import { canSeeCosts } from "@/server/analytics/load";
import { loadMatchInputs } from "@/server/analytics/jobs";
import { findDuplicates } from "@/server/analytics/matching";
import { LinkForm, LinkMenu, ProbableButtons } from "../data-ui";

export const metadata: Metadata = { title: "Data check" };

const TABS = [
  ["matched", "Matched"],
  ["probable", "Probable"],
  ["unmatched", "Unmatched courier shipments"],
  ["fulfilled", "Fulfilled, no courier shipment"],
  ["duplicates", "Duplicates"],
] as const;
type Tab = (typeof TABS)[number][0];
const METHOD: Record<string, string> = { AWB: "AWB on Shopify fulfillment", ORDER_NO: "Order number", PROBABLE: "Phone + PIN + date + value", MANUAL: "Linked by hand" };

export default async function DataCheckPage({ searchParams }: PageProps<"/analytics/data-check">) {
  const user = await requirePagePermission("analytics.read");
  const system = supabaseAdmin();
  const { data: app } = await system.from("app_settings").select("sales_can_see_costs").maybeSingle();
  if (!canSeeCosts(user.role, app?.sales_can_see_costs ?? false)) {
    return (
      <div className="space-y-6">
        <PageHeader title="Data check" />
        <Card title="Not available for your role">
          <p className="text-sm text-slate-600">An administrator can allow Sales users to see Analytics in Settings → Analytics.</p>
        </Card>
      </div>
    );
  }
  const sp = await searchParams;
  const tab: Tab = (TABS.map((t) => t[0]) as readonly string[]).includes(String(sp.tab)) ? (sp.tab as Tab) : "probable";
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase().slice(0, 60) : "";
  const isAdmin = can(user.role, "settings.manage");

  const { ships, orders, links } = await loadMatchInputs(system);
  const [{ data: couriers }, details, orderRows] = await Promise.all([
    system.from("couriers").select("id, name"),
    fetchAll((a, b) => system.from("shipments").select("id, courier_id, carrier_name, current_status, ship_to_name, ship_to_city").eq("is_demo", false).order("id").range(a, b)),
    fetchAll((a, b) => system.from("shopify_orders").select("id, name, ordered_at, total, customer_name, city, cancelled_at, fulfillment_status, fulfillment_tracking, is_test").order("id").range(a, b)),
  ]);
  const courierName = (id: string | null) => (couriers ?? []).find((c) => c.id === id)?.name ?? null;
  const det = new Map(details.map((d) => [d.id, d]));
  const ord = new Map(orderRows.map((o) => [o.id, o]));
  const linkBy = new Map(links.map((l) => [l.shipmentId, l]));
  const active = ships.filter((s) => !s.cancelled);
  const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
  const carrierOf = (id: string) => {
    const d = det.get(id);
    return carriedBy(d?.carrier_name ?? null, courierName(d?.courier_id ?? null)) ?? "—";
  };
  const match = (text: string) => !q || text.toLowerCase().includes(q);

  const matched = active.filter((s) => linkBy.get(s.id)?.status === "CONFIRMED");
  const probable = active.filter((s) => linkBy.get(s.id)?.status === "PROBABLE");
  const unmatched = active.filter((s) => !linkBy.has(s.id) || linkBy.get(s.id)!.status === "REJECTED");
  const linkedOrders = new Set(links.filter((l) => l.status !== "REJECTED" && l.orderId).map((l) => l.orderId));
  const fulfilledNoShip = orderRows.filter((o) => !o.is_test && !o.cancelled_at && /^(FULFILLED|PARTIALLY_FULFILLED)$/.test(o.fulfillment_status ?? "") && !linkedOrders.has(o.id));
  const duplicates = findDuplicates(ships, links, orders);
  const counts: Record<Tab, number> = { matched: matched.length, probable: probable.length, unmatched: unmatched.length, fulfilled: fulfilledNoShip.length, duplicates: duplicates.length };
  const { data: log } = await system.from("analytics_sync_log").select("created_at, kind, ok, message").order("created_at", { ascending: false }).limit(1);

  const shipCells = (id: string) => {
    const s = ships.find((x) => x.id === id)!;
    const d = det.get(id);
    return (
      <>
        <td className="py-1.5 pr-4">
          <Link href={`/shipments/${id}`} className="text-brand-700 hover:underline">
            {s.awb ?? "—"}
          </Link>
          <div className="text-xs text-slate-500">
            {carrierOf(id)} · {d?.current_status?.replace(/_/g, " ").toLowerCase()}
          </div>
        </td>
        <td className="py-1.5 pr-4 text-xs">
          {s.orderNo ?? "—"}
          <div className="text-slate-500">{day(s.shippedAt)}</div>
        </td>
        <td className="py-1.5 pr-4 text-xs">
          {d?.ship_to_name ?? "—"}
          <div className="text-slate-500">{d?.ship_to_city ?? ""}</div>
        </td>
        <td className="py-1.5 pr-4 text-right text-xs tabular-nums">{fmt(s.value, "inr")}</td>
      </>
    );
  };
  const orderCell = (orderId: string | null) => {
    const o = orderId ? ord.get(orderId) : null;
    return o ? (
      <td className="py-1.5 pr-4 text-xs">
        <span className="font-medium text-slate-900">{o.name}</span> · {day(o.ordered_at)} · {fmt(Number(o.total), "inr")}
        <div className="text-slate-500">
          {o.customer_name ?? ""} {o.city ? `· ${o.city}` : ""}
        </div>
      </td>
    ) : (
      <td className="py-1.5 pr-4 text-xs text-slate-400">—</td>
    );
  };
  const head = (cols: string[]) => (
    <thead className="text-xs text-slate-500">
      <tr>
        {cols.map((c) => (
          <th key={c} className={clsx("py-2 pr-4 font-medium", c === "Value" && "text-right")}>
            {c}
          </th>
        ))}
      </tr>
    </thead>
  );
  const shipHead = ["Courier shipment (AWB)", "Order ref / date", "Consignee", "Value"];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Data check"
        description={
          <>
            How courier shipments are matched to Shopify orders: (1) AWB on a Shopify fulfillment, (2) order number (with or without #, or Shipway&apos;s _n), (3) probable: same phone, PIN, within 7 days and ±₹5. Matched = website order; unmatched = direct / phone order. Your decisions are kept on every sync.{" "}
            <Link href="/analytics" className="text-brand underline">
              Back to Analytics
            </Link>
          </>
        }
      />
      {log?.[0] ? (
        <p className={clsx("text-sm", log[0].ok ? "text-slate-600" : "text-red-700")}>
          Last sync {new Date(log[0].created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}: {log[0].message}.{" "}
          <Link href="/analytics/sync" className="text-brand underline">
            Sync log
          </Link>
        </p>
      ) : null}
      <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 text-sm">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/analytics/data-check?tab=${k}`} className={clsx("-mb-px whitespace-nowrap border-b-2 px-3 py-2 font-medium", tab === k ? "border-brand text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
            {label} <span className="tabular-nums text-slate-400">({counts[k]})</span>
          </Link>
        ))}
      </nav>
      <form className="flex gap-2">
        <input type="hidden" name="tab" value={tab} />
        <input name="q" defaultValue={q} placeholder="Search AWB, order no., name…" aria-label="Search" className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-sm" />
      </form>

      <Card>
        <div className="overflow-x-auto">
          {tab === "matched" ? (
            <table className="min-w-full text-left text-sm">
              {head([...shipHead, "Shopify order", "Matched by", ""])}
              <tbody className="divide-y divide-slate-100">
                {matched
                  .filter((s) => match(`${s.awb} ${s.orderNo} ${ord.get(linkBy.get(s.id)!.orderId!)?.name ?? ""}`))
                  .slice(0, 300)
                  .map((s) => (
                    <tr key={s.id} className="align-top">
                      {shipCells(s.id)}
                      {orderCell(linkBy.get(s.id)!.orderId)}
                      <td className="py-1.5 pr-4 text-xs">{METHOD[linkBy.get(s.id)!.method]}</td>
                      <td className="py-1.5 text-xs">{isAdmin ? <LinkMenu shipmentId={s.id} manual={linkBy.get(s.id)!.manual} /> : null}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : null}
          {tab === "probable" ? (
            probable.length ? (
              <table className="min-w-full text-left text-sm">
                {head([...shipHead, "Probable Shopify order", ""])}
                <tbody className="divide-y divide-slate-100">
                  {probable.map((s) => (
                    <tr key={s.id} className="align-top">
                      {shipCells(s.id)}
                      {orderCell(linkBy.get(s.id)!.orderId)}
                      <td className="py-1.5 text-xs">{isAdmin ? <ProbableButtons shipmentId={s.id} orderId={linkBy.get(s.id)!.orderId!} /> : "Waiting for an administrator"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-slate-500">Nothing to confirm.</p>
            )
          ) : null}
          {tab === "unmatched" ? (
            <>
              <p className="mb-3 text-sm text-slate-600">Courier shipments with no Shopify order: counted as Direct / Phone orders with the courier&apos;s declared value. Link any that belong to a website order.</p>
              <table className="min-w-full text-left text-sm">
                {head([...shipHead, ""])}
                <tbody className="divide-y divide-slate-100">
                  {unmatched
                    .filter((s) => match(`${s.awb} ${s.orderNo} ${det.get(s.id)?.ship_to_name ?? ""}`))
                    .map((s) => (
                      <tr key={s.id} className="align-top">
                        {shipCells(s.id)}
                        <td className="py-1.5 text-xs">{isAdmin ? <div className="space-y-1"><LinkForm shipmentId={s.id} />{linkBy.get(s.id)?.manual ? <LinkMenu shipmentId={s.id} manual /> : null}</div> : null}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          ) : null}
          {tab === "fulfilled" ? (
            <>
              <p className="mb-3 text-sm text-slate-600">Fulfilled in Shopify, but no courier shipment in the app. Delhivery and Ekart AWBs are added automatically; others are shipped with a courier that isn&apos;t connected, or the AWB isn&apos;t in your courier account. Their sales count; their delivery charges can&apos;t.</p>
              <table className="min-w-full text-left text-sm">
                {head(["Shopify order", "Tracking on Shopify"])}
                <tbody className="divide-y divide-slate-100">
                  {fulfilledNoShip
                    .filter((o) => match(`${o.name} ${o.customer_name ?? ""}`))
                    .sort((a, b) => b.ordered_at.localeCompare(a.ordered_at))
                    .map((o) => (
                      <tr key={o.id} className="align-top">
                        {orderCell(o.id)}
                        <td className="py-1.5 pr-4 text-xs">{((o.fulfillment_tracking ?? []) as { awb: string; company: string | null }[]).map((t) => `${t.company ?? "Carrier not named"}: ${t.awb}`).join(" · ") || "No tracking number on the fulfillment"}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          ) : null}
          {tab === "duplicates" ? (
            duplicates.length ? (
              <table className="min-w-full text-left text-sm">
                {head(["Duplicate", "Shipments", "Counted"])}
                <tbody className="divide-y divide-slate-100">
                  {duplicates.map((d) => (
                    <tr key={`${d.kind}-${d.key}`} className="align-top">
                      <td className="py-1.5 pr-4 text-xs">
                        <span className="font-medium text-slate-900">{d.kind === "SAME_AWB" ? "Same AWB twice" : `Order ${ord.get(d.key)?.name ?? ""} booked more than once`}</span>
                        <div className="text-slate-500">{d.detail}</div>
                      </td>
                      <td className="py-1.5 pr-4 text-xs">
                        {d.shipmentIds.map((id) => (
                          <div key={id}>
                            <Link href={`/shipments/${id}`} className="text-brand-700 hover:underline">
                              {ships.find((s) => s.id === id)?.awb}
                            </Link>{" "}
                            · {carrierOf(id)} · {det.get(id)?.current_status?.replace(/_/g, " ").toLowerCase()}
                          </div>
                        ))}
                      </td>
                      <td className="py-1.5 text-xs">{d.kind === "SAME_AWB" ? "Once (the courier's own copy)" : "Sales once (from Shopify); every shipment's charges, as each was booked and billed"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-slate-500">No duplicates.</p>
            )
          ) : null}
        </div>
      </Card>
    </div>
  );
}

async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 500_000; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}
