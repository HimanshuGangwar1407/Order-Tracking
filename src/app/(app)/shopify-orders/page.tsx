import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { buttonClasses, EmptyState, inputClasses, PageHeader, StatusBadge } from "@/components/ui";
import { formatDateTime, formatMoney } from "@/lib/format";
import type { NormalizedStatus } from "@/lib/couriers/types";
import { can } from "@/lib/permissions";
import { shopifyEnvStatus } from "@/lib/shopify/config";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { getAppSettings } from "@/server/settings";
import { listShopifyOrders, parseShopifyOrderFilters, SHOPIFY_PAGE_SIZE, shopifyFiltersToParams, type ShopifyOrderListRow } from "@/server/shopify/list";
import { shippingState } from "@/server/shopify/orders";
import { RetryFulfillment } from "./retry-button";

export const metadata: Metadata = { title: "Shopify Orders" };

const STATE_META = {
  unshipped: { label: "Unshipped", cls: "bg-amber-50 text-amber-800 ring-amber-600/20" },
  shipped: { label: "Shipped", cls: "bg-blue-50 text-blue-700 ring-blue-600/20" },
  cancelled: { label: "Cancelled", cls: "bg-slate-100 text-slate-600 ring-slate-500/20" },
} as const;

export default async function ShopifyOrdersPage({ searchParams }: PageProps<"/shopify-orders">) {
  const user = await requireUser();
  const filters = parseShopifyOrderFilters(await searchParams);
  const db = await supabaseServer();
  const [{ rows, total }, settings, { count: anyOrders }] = await Promise.all([listShopifyOrders(filters), getAppSettings(), db.from("shopify_orders").select("id", { count: "exact", head: true })]);
  const tz = settings.timezone;
  const canBook = can(user.role, "shipments.write");
  const isAdmin = can(user.role, "settings.manage");
  const connected = shopifyEnvStatus().configured;
  const pages = Math.max(1, Math.ceil(total / SHOPIFY_PAGE_SIZE));
  const href = (o: Record<string, string | null>) => `/shopify-orders?${shopifyFiltersToParams(filters, o)}`;
  const tab = filters.status ?? "all";

  return (
    <div>
      <PageHeader
        title="Shopify Orders"
        description={`${total} order${total === 1 ? "" : "s"}${filters.q || filters.payment || filters.from || filters.to ? " match the filters" : ""}. Orders arrive from your Shopify store in real time (webhooks) and every 15 minutes.`}
        actions={
          isAdmin ? (
            <Link href="/settings/integrations/shopify" className={buttonClasses.secondary}>
              Shopify settings
            </Link>
          ) : null
        }
      />

      {!anyOrders ? (
        <EmptyState title={connected ? "No Shopify orders yet" : "Shopify isn't connected yet"}>
          {connected ? "Run the first import in Settings → Integrations → Shopify." : "Follow SHOPIFY_SETUP.md, then open Settings → Integrations → Shopify."}{" "}
          {isAdmin ? (
            <Link href="/settings/integrations/shopify" className="text-brand underline">
              Open Shopify settings
            </Link>
          ) : null}
        </EmptyState>
      ) : (
        <>
          <nav className="mb-3 flex flex-wrap gap-1 text-sm" aria-label="Order status">
            {(["unshipped", "shipped", "cancelled", "all"] as const).map((s) => (
              <Link key={s} href={href({ status: s, page: null })} className={clsx("rounded-md px-3 py-1.5", tab === s ? "bg-brand-50 font-medium text-brand-700" : "text-slate-600 hover:bg-slate-100")}>
                {s === "all" ? "All" : STATE_META[s].label}
              </Link>
            ))}
          </nav>
          <form className="mb-4 grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:grid-cols-6" role="search">
            <input type="hidden" name="status" value={tab} />
            <input name="q" defaultValue={filters.q} placeholder="Order no., customer, phone or PIN" aria-label="Search" className={clsx(inputClasses, "col-span-2")} />
            <select name="payment" defaultValue={filters.payment ?? ""} aria-label="Payment" className={inputClasses}>
              <option value="">COD + prepaid</option>
              <option value="COD">COD</option>
              <option value="PREPAID">Prepaid</option>
            </select>
            <input type="date" name="from" defaultValue={filters.from} aria-label="From" className={inputClasses} />
            <input type="date" name="to" defaultValue={filters.to} aria-label="To" className={inputClasses} />
            <div className="flex gap-2">
              <button className={buttonClasses.primary}>Filter</button>
              <Link href="/shopify-orders" className={buttonClasses.secondary}>
                Reset
              </Link>
            </div>
          </form>

          {rows.length ? (
            <>
              {/* Phones: cards */}
              <ul className="space-y-2 sm:hidden">
                {rows.map((o) => (
                  <li key={o.id} className="rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">{o.name}</span>
                      <StateBadge o={o} />
                    </div>
                    <p className="mt-1 text-slate-700">
                      {o.customer_name ?? "—"} · {o.phone ?? "no phone"}
                    </p>
                    <p className="text-xs text-slate-500">
                      {[o.city, o.state, o.postal_code].filter(Boolean).join(", ")} · {formatDateTime(o.ordered_at, tz)}
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      {payment(o)} · {formatMoney(Number(o.total), o.currency)} · {itemCount(o)}
                    </p>
                    <Action o={o} canBook={canBook} />
                  </li>
                ))}
              </ul>
              {/* Wider screens: table */}
              <div className="hidden overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm sm:block">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Order</th>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2">Ship to</th>
                      <th className="px-3 py-2">Payment</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2">Items</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((o) => (
                      <tr key={o.id} className="align-top">
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900">{o.name}</div>
                          <div className="text-xs text-slate-500">{formatDateTime(o.ordered_at, tz)}</div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="text-slate-900">{o.customer_name ?? "—"}</div>
                          <div className="text-xs text-slate-500">{o.phone ?? "no phone"}</div>
                        </td>
                        <td className="px-3 py-2 text-xs text-slate-700">
                          {[o.city, o.state].filter(Boolean).join(", ") || "—"}
                          <div className="text-slate-500">{o.postal_code ?? ""}</div>
                        </td>
                        <td className="px-3 py-2 text-xs">{payment(o)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{formatMoney(Number(o.total), o.currency)}</td>
                        <td className="px-3 py-2 text-xs text-slate-600">{itemCount(o)}</td>
                        <td className="px-3 py-2">
                          <StateBadge o={o} />
                          {o.shipment ? (
                            <div className="mt-1 flex flex-col items-start gap-1 text-xs">
                              <Link href={`/shipments/${o.shipment.id}`} className="font-mono text-brand hover:underline">
                                {o.shipment.awb ?? "Shipment"}
                              </Link>
                              <StatusBadge status={o.shipment.current_status as NormalizedStatus} />
                            </div>
                          ) : o.fulfillment_status ? (
                            <div className="mt-1 text-xs text-slate-500">Shopify: {o.fulfillment_status.toLowerCase().replace(/_/g, " ")}</div>
                          ) : null}
                          {o.fulfillment_error ? (
                            <div className="mt-1 max-w-56 text-xs text-amber-800">
                              Shopify update failed: {o.fulfillment_error}
                              {canBook && o.shipment_id && !o.fulfillment_pushed_at ? <RetryFulfillment orderId={o.id} /> : null}
                            </div>
                          ) : o.fulfillment_pushed_at ? (
                            <div className="mt-1 text-xs text-green-700">Tracking sent to Shopify</div>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Action o={o} canBook={canBook} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {pages > 1 ? (
                <div className="mt-3 flex items-center justify-between text-sm">
                  <span className="text-slate-500">
                    Page {filters.page} of {pages}
                  </span>
                  <div className="flex gap-2">
                    {filters.page > 1 ? (
                      <Link href={href({ page: String(filters.page - 1) })} className={buttonClasses.secondary}>
                        Previous
                      </Link>
                    ) : null}
                    {filters.page < pages ? (
                      <Link href={href({ page: String(filters.page + 1) })} className={buttonClasses.secondary}>
                        Next
                      </Link>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            <EmptyState title="No orders match">Try another status tab or clear the filters.</EmptyState>
          )}
        </>
      )}
    </div>
  );
}

function payment(o: ShopifyOrderListRow) {
  return o.payment_type === "COD" ? `COD ${formatMoney(Number(o.cod_amount ?? o.total), o.currency)}` : "Prepaid";
}

function itemCount(o: ShopifyOrderListRow) {
  const units = (o.items ?? []).reduce((n, i) => n + i.quantity, 0);
  return `${units} item${units === 1 ? "" : "s"}${o.total_weight_kg !== null ? ` · ${Number(o.total_weight_kg)} kg` : ""}`;
}

function StateBadge({ o }: { o: ShopifyOrderListRow }) {
  const m = STATE_META[shippingState(o)];
  return <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", m.cls)}>{m.label}</span>;
}

function Action({ o, canBook }: { o: ShopifyOrderListRow; canBook: boolean }) {
  if (shippingState(o) !== "unshipped") return null;
  if (!canBook) return <span className="text-xs text-slate-500">View only</span>;
  return (
    <Link href={`/send?shopify_order=${o.id}`} className={clsx(buttonClasses.primary, "mt-2 inline-flex py-1.5 sm:mt-0")}>
      Ship this order
    </Link>
  );
}
