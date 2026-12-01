import type { Metadata } from "next";
import Link from "next/link";
import clsx from "clsx";
import { Download, Upload } from "lucide-react";
import { Card, EmptyState, PageHeader, buttonClasses, inputClasses } from "@/components/ui";
import { formatDate, formatMoney } from "@/lib/format";
import { can } from "@/lib/permissions";
import { supabaseServer } from "@/lib/supabase/server";
import { requireUser } from "@/server/auth/session";
import { COD_EXCEPTION_TYPES, TYPE_LABELS } from "@/server/exceptions/engine";
import { loadCodRows, loadRemittances } from "@/server/remittance/queries";
import { daysBetween, summarizeCod } from "@/server/remittance/summary";
import { getAppSettings } from "@/server/settings";
import { PendingCodTable, ReconcileNowButton, RemittanceDaysInput, SyncCourierButton, type PendingRow } from "./remittance-ui";

export const metadata: Metadata = { title: "COD & Remittance" };

const TABS = [
  ["overview", "Overview"],
  ["remittances", "Remittances"],
  ["pending", "Pending COD"],
  ["reconciliation", "Reconciliation"],
] as const;
type Tab = (typeof TABS)[number][0];

const DAY = 86_400_000;
const ist = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ms));
const okDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const inr = (n: number) => formatMoney(n, "INR");
/** Today and the default period start (last 90 days), IST. */
function defaultDates(now = Date.now()) {
  return { today: ist(now), from: ist(now - 89 * DAY) };
}

/** How remittances get into the app: none of the couriers documents a remittance API. */
const METHOD = "Report upload · no remittance API";

export default async function CodRemittancePage({ searchParams }: PageProps<"/cod-remittance">) {
  const user = await requireUser();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const tab: Tab = (TABS.map((t) => t[0]) as readonly string[]).includes(str("tab")) ? (str("tab") as Tab) : "overview";
  const dates = defaultDates();
  const today = dates.today;
  let from = okDate(sp.from) ? sp.from : dates.from;
  let to = okDate(sp.to) ? sp.to : today;
  if (from > to) [from, to] = [to, from];
  const courier = /^[0-9a-f-]{36}$/i.test(str("courier")) ? str("courier") : "";
  const showDemo = str("demo") === "1";
  const canEdit = can(user.role, "cod.reconcile");

  const db = await supabaseServer();
  const settings = await getAppSettings();
  const tz = settings.timezone;
  const [{ data: couriers }, allCods, allRemittances, { data: app }] = await Promise.all([
    db.from("couriers").select("id, name, code, adapter_key, settings").neq("adapter_key", "mock").order("name"),
    loadCodRows(db),
    loadRemittances(db),
    db.from("app_settings").select("cod_remittance_days").maybeSingle(),
  ]);
  // Demo rows only when asked for, so real figures match the courier dashboards.
  const cods = allCods.filter((c) => c.isDemo === showDemo);
  const remittances = allRemittances.filter((r) => r.isDemo === showDemo);
  const hasDemo = allCods.some((c) => c.isDemo) || allRemittances.some((r) => r.isDemo);
  const range = { from, to };
  const s = summarizeCod(cods, remittances, range, today, courier || null);
  const qs = (extra: Record<string, string>) => `/cod-remittance?${new URLSearchParams({ tab, from, to, ...(courier ? { courier } : {}), ...(showDemo ? { demo: "1" } : {}), ...extra })}`;
  const defaultDays = app?.cod_remittance_days ?? 7;

  return (
    <div className="space-y-6">
      <PageHeader
        title="COD & Remittance"
        description="Cash on delivery collected by each courier, what they've remitted to you (UTR, deductions, net) and what is still pending or overdue."
        actions={
          canEdit ? (
            <div className="flex flex-wrap items-start gap-2">
              <Link href={`/cod-remittance/upload${courier ? `?courier=${courier}` : ""}`} className={buttonClasses.primary}>
                <Upload className="size-4" aria-hidden /> Upload remittance report
              </Link>
              <Link href="/cod-remittance/bank" className={buttonClasses.secondary}>
                Match bank statement
              </Link>
              <ReconcileNowButton />
            </div>
          ) : null
        }
      />

      <form className="flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="tab" value={tab} />
        {showDemo ? <input type="hidden" name="demo" value="1" /> : null}
        <label className="text-xs text-slate-500">
          From
          <input type="date" name="from" defaultValue={from} className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          To
          <input type="date" name="to" defaultValue={to} className={inputClasses} />
        </label>
        <label className="text-xs text-slate-500">
          Courier
          <select name="courier" defaultValue={courier} className={inputClasses}>
            <option value="">All couriers</option>
            {(couriers ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button className={buttonClasses.secondary}>Apply</button>
        {hasDemo ? (
          <Link href={`/cod-remittance?${new URLSearchParams({ tab, from, to, ...(showDemo ? {} : { demo: "1" }) })}`} className="ml-auto text-xs text-slate-500 underline">
            {showDemo ? "Show real data" : "Show demo data"}
          </Link>
        ) : null}
      </form>

      <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 text-sm">
        {TABS.map(([k, label]) => (
          <Link key={k} href={qs({ tab: k })} className={clsx("-mb-px whitespace-nowrap border-b-2 px-3 py-2 font-medium", tab === k ? "border-brand text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
            {label}
          </Link>
        ))}
      </nav>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {(
          [
            ["Total COD (delivered)", inr(s.deliveredCod), `${s.deliveredCount} shipments delivered`, "text-slate-900", qs({ tab: "pending" })],
            ["Remitted", inr(s.remittedGross), `${inr(s.remittedNet)} net paid · ${s.remittances} remittance${s.remittances === 1 ? "" : "s"}`, "text-green-700", qs({ tab: "remittances" })],
            ["Deductions", inr(s.deductions), "freight, COD, RTO and other charges", "text-slate-900", qs({ tab: "remittances" })],
            ["Pending", inr(s.pending), `${s.pendingCount} delivered, not yet remitted`, "text-amber-700", qs({ tab: "pending" })],
            ["Overdue", inr(s.overdue), `${s.overdueCount} past the expected date`, s.overdue ? "text-red-700" : "text-slate-900", qs({ tab: "pending", overdue: "1" })],
            ["In process", inr(s.inProcess), "remittances not yet paid", "text-blue-700", qs({ tab: "remittances" })],
          ] as const
        ).map(([label, value, sub, tone, href]) => (
          <Link key={label} href={href} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-100">
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className={clsx("mt-1 text-xl font-semibold tabular-nums", tone)}>{value}</p>
            <p className="mt-0.5 text-xs text-slate-500">{sub}</p>
          </Link>
        ))}
      </div>
      <p className="-mt-3 text-xs text-slate-500">
        COD counts by delivery date and remittances by remittance date, {formatDate(`${from}T12:00:00+05:30`, tz)} to {formatDate(`${to}T12:00:00+05:30`, tz)}. Pending and overdue are as of today.
      </p>

      {tab === "overview" ? (
        <Card
          title="By courier"
          actions={
            <ExportLinks type="cod_remittances" from={from} to={to} label="Remittances" />
          }
        >
          <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Courier</th>
                  <th className="py-2 pr-4 text-right">Delivered COD</th>
                  <th className="py-2 pr-4 text-right">Remitted</th>
                  <th className="py-2 pr-4 text-right">Deductions</th>
                  <th className="py-2 pr-4 text-right">Net paid</th>
                  <th className="py-2 pr-4 text-right">Pending</th>
                  <th className="py-2 pr-4 text-right">Overdue</th>
                  <th className="py-2 pr-4">Last remittance</th>
                  <th className="py-2 pr-4">Cycle (days)</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(couriers ?? [])
                  .filter((c) => !courier || c.id === courier)
                  .map((c) => {
                    const cs = summarizeCod(cods, remittances, range, today, c.id);
                    const last = remittances.filter((r) => r.courierId === c.id && r.remittedOn).sort((a, b) => b.remittedOn!.localeCompare(a.remittedOn!))[0];
                    const days = (c.settings as { remittance_days?: number } | null)?.remittance_days ?? null;
                    return (
                      <tr key={c.id} className="align-top">
                        <td className="py-2 pr-4">
                          <div className="font-medium text-slate-900">{c.name}</div>
                          <div className="text-xs whitespace-nowrap text-slate-500">{METHOD}</div>
                        </td>
                        <td className="py-2 pr-4 text-right tabular-nums">{inr(cs.deliveredCod)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums text-green-700">{inr(cs.remittedGross)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{inr(cs.deductions)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums">{inr(cs.remittedNet)}</td>
                        <td className="py-2 pr-4 text-right tabular-nums text-amber-700">{inr(cs.pending)}</td>
                        <td className={clsx("py-2 pr-4 text-right tabular-nums", cs.overdue && "font-medium text-red-700")}>{inr(cs.overdue)}</td>
                        <td className="py-2 pr-4 text-xs">{last ? `${formatDate(`${last.remittedOn}T12:00:00+05:30`, tz)} · ${inr(last.net)}` : "None yet"}</td>
                        <td className="py-2 pr-4">{canEdit ? <RemittanceDaysInput courierId={c.id} value={days} fallback={defaultDays} /> : <span className="text-xs">{days ?? defaultDays}</span>}</td>
                        <td className="py-2">
                          {canEdit ? (
                            <div className="flex flex-col items-start gap-1">
                              <SyncCourierButton courierId={c.id} />
                              <Link href={`/cod-remittance/upload?courier=${c.id}`} className="text-xs text-brand hover:underline">
                                Upload {c.name} report
                              </Link>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Collected COD is updated automatically from delivery status; overdue COD and amount mismatches are checked every night and raised as exceptions. Cycle: days from delivery to the expected remittance (empty = {defaultDays}, the default in Settings).
          </p>
        </Card>
      ) : null}

      {tab === "remittances" ? <RemittancesTab rows={remittances.filter((r) => (!courier || r.courierId === courier) && (!r.remittedOn || (r.remittedOn >= from && r.remittedOn <= to)))} tz={tz} from={from} to={to} canEdit={canEdit} /> : null}

      {tab === "pending" ? (
        (() => {
          const onlyOverdue = str("overdue") === "1";
          const rows: PendingRow[] = cods
            .filter((c) => c.status === "COLLECTED" && (!courier || c.courierId === courier) && c.collectedOn && c.collectedOn >= from && c.collectedOn <= to)
            .map((c) => {
              const overdue = c.expectedOn && c.expectedOn < today ? daysBetween(c.expectedOn, today) : null;
              return {
                id: c.id,
                shipmentId: c.shipmentId,
                awb: c.awb ?? "—",
                orderNo: c.orderNo,
                courier: c.carrierName !== c.courierName ? `${c.courierName} · carried by ${c.carrierName}` : c.courierName,
                amount: inr(c.amount),
                delivered: c.collectedOn ? formatDate(`${c.collectedOn}T12:00:00+05:30`, tz) : "—",
                expected: c.expectedOn ? formatDate(`${c.expectedOn}T12:00:00+05:30`, tz) : "—",
                daysPending: c.collectedOn ? daysBetween(c.collectedOn, today) : null,
                overdueDays: overdue,
              };
            })
            .filter((r) => !onlyOverdue || r.overdueDays !== null)
            .sort((a, b) => (b.overdueDays ?? -1) - (a.overdueDays ?? -1) || (b.daysPending ?? 0) - (a.daysPending ?? 0));
          return (
            <Card
              title={`${onlyOverdue ? "Overdue" : "Pending"} COD (${rows.length})`}
              actions={
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <Link href={qs({ tab: "pending", ...(onlyOverdue ? {} : { overdue: "1" }) })} className="text-brand underline">
                    {onlyOverdue ? "Show all pending" : "Only overdue"}
                  </Link>
                  <ExportLinks type="cod" from={from} to={to} label="COD" />
                </div>
              }
            >
              {rows.length ? (
                <PendingCodTable rows={rows} canEdit={canEdit} />
              ) : (
                <EmptyState title={onlyOverdue ? "Nothing overdue" : "No pending COD"}>Every delivered COD shipment in this period is in a remittance.</EmptyState>
              )}
            </Card>
          );
        })()
      ) : null}

      {tab === "reconciliation" ? <ReconciliationTab courier={courier} remittances={remittances.filter((r) => !courier || r.courierId === courier)} tz={tz} /> : null}
    </div>
  );
}

function ExportLinks({ type, from, to, label }: { type: string; from: string; to: string; label: string }) {
  const href = (format: string) => `/api/exports/report?${new URLSearchParams({ type, format, from, to })}`;
  return (
    <span className="inline-flex items-center gap-2 text-xs text-slate-600">
      <Download className="size-3.5" aria-hidden /> {label}:
      {(["xlsx", "csv", "pdf"] as const).map((f) => (
        <a key={f} href={href(f)} className="text-brand hover:underline">
          {f === "xlsx" ? "Excel" : f.toUpperCase()}
        </a>
      ))}
    </span>
  );
}

function RemittancesTab({ rows, tz, from, to, canEdit }: { rows: Awaited<ReturnType<typeof loadRemittances>>; tz: string; from: string; to: string; canEdit: boolean }) {
  return (
    <Card title={`Remittances (${rows.length})`} actions={<ExportLinks type="cod_remittances" from={from} to={to} label="Export" />}>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="text-xs text-slate-500">
              <tr>
                <th className="py-2 pr-4">Date</th>
                <th className="py-2 pr-4">Courier</th>
                <th className="py-2 pr-4">Remittance / UTR</th>
                <th className="py-2 pr-4 text-right">Gross</th>
                <th className="py-2 pr-4 text-right">Deductions</th>
                <th className="py-2 pr-4 text-right">Net</th>
                <th className="py-2 pr-4 text-right">Shipments</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2">In bank</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 pr-4 whitespace-nowrap">{r.remittedOn ? formatDate(`${r.remittedOn}T12:00:00+05:30`, tz) : "—"}</td>
                  <td className="py-2 pr-4">{r.courierName}</td>
                  <td className="py-2 pr-4">
                    <Link href={`/cod-remittance/${r.id}`} className="font-medium text-brand-700 hover:underline">
                      {r.ref}
                    </Link>
                    {r.utr && r.utr !== r.ref ? <div className="text-xs text-slate-500">UTR {r.utr}</div> : null}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums">{inr(r.gross)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{inr(r.deductions)}</td>
                  <td className="py-2 pr-4 text-right font-medium tabular-nums">{inr(r.net)}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">
                    {r.items}
                    {r.notInApp ? <div className="text-xs text-amber-700">{r.notInApp} not in app</div> : null}
                  </td>
                  <td className="py-2 pr-4">
                    <span className={clsx("rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", r.status === "REMITTED" ? "bg-green-50 text-green-700 ring-green-600/20" : r.status === "PROCESSING" ? "bg-blue-50 text-blue-700 ring-blue-600/20" : "bg-amber-50 text-amber-800 ring-amber-600/20")}>
                      {r.status === "REMITTED" ? "Remitted" : r.status === "PROCESSING" ? "Processing" : "Pending"}
                    </span>
                  </td>
                  <td className={clsx("py-2 text-xs", r.bankAmount !== null && Math.abs(r.bankAmount - r.net) > 1 && "font-medium text-red-700")}>
                    {r.bankReceivedOn ? `${formatDate(`${r.bankReceivedOn}T12:00:00+05:30`, tz)} · ${inr(r.bankAmount ?? 0)}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No remittances in this period">
          {canEdit ? (
            <>
              None of the couriers has a remittance API: <Link href="/cod-remittance/upload" className="text-brand underline">upload a remittance report</Link> exported from the courier&apos;s dashboard.
            </>
          ) : (
            "Remittances appear here once a remittance report has been uploaded."
          )}
        </EmptyState>
      )}
    </Card>
  );
}

async function ReconciliationTab({ courier, remittances, tz }: { courier: string; remittances: Awaited<ReturnType<typeof loadRemittances>>; tz: string }) {
  const db = await supabaseServer();
  let q = db
    .from("exceptions")
    .select("id, type, priority, details, opened_at, shipment:shipments!inner(id, awb, order_no, courier_id, courier:couriers(name))")
    .in("type", [...COD_EXCEPTION_TYPES])
    .neq("status", "RESOLVED")
    .order("opened_at", { ascending: false })
    .limit(500);
  if (courier) q = q.eq("shipment.courier_id", courier);
  const { data: open } = await q;
  const counts = new Map<string, number>();
  for (const x of open ?? []) counts.set(x.type, (counts.get(x.type) ?? 0) + 1);
  const notInApp = remittances.filter((r) => r.notInApp > 0);
  const bankDiff = remittances.filter((r) => r.bankAmount !== null && Math.abs(r.bankAmount - r.net) > 1);
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {COD_EXCEPTION_TYPES.map((t) => (
          <Link key={t} href={`/exceptions?type=${t}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-brand-100">
            <p className="text-xs font-medium text-slate-500">{TYPE_LABELS[t]}</p>
            <p className={clsx("mt-1 text-xl font-semibold tabular-nums", counts.get(t) ? "text-red-700" : "text-slate-900")}>{counts.get(t) ?? 0}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {t === "COD_MISMATCH" ? "our COD amount ≠ amount remitted" : t === "COD_NOT_REMITTED" ? "delivered, past the expected date, in no remittance" : "AWB listed in more than one remittance"}
            </p>
          </Link>
        ))}
      </div>
      <Card title={`Open COD exceptions (${open?.length ?? 0})`}>
        {open?.length ? (
          <ul className="divide-y divide-slate-100 text-sm">
            {open.map((x) => (
              <li key={x.id} className="py-2">
                <Link href={`/exceptions?id=${x.id}`} className="font-medium text-brand-700 hover:underline">
                  {TYPE_LABELS[x.type as (typeof COD_EXCEPTION_TYPES)[number]] ?? x.type} · {x.shipment.awb ?? x.shipment.order_no}
                </Link>
                <span className="text-xs text-slate-500"> · {x.shipment.courier?.name}</span>
                <p className="text-xs text-slate-600">{x.details}</p>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Nothing to reconcile">No COD mismatches, overdue COD or double remittances.</EmptyState>
        )}
      </Card>
      {notInApp.length || bankDiff.length ? (
        <Card title="Remittance checks">
          <ul className="space-y-1 text-sm">
            {notInApp.map((r) => (
              <li key={`n-${r.id}`}>
                <Link href={`/cod-remittance/${r.id}`} className="text-brand-700 hover:underline">
                  {r.courierName} {r.ref}
                </Link>{" "}
                lists {r.notInApp} AWB{r.notInApp === 1 ? "" : "s"} that aren&apos;t in the app.
              </li>
            ))}
            {bankDiff.map((r) => (
              <li key={`b-${r.id}`} className="text-red-700">
                {r.courierName} {r.ref}: bank credited {inr(r.bankAmount!)} on {formatDate(`${r.bankReceivedOn}T12:00:00+05:30`, tz)}, remittance net is {inr(r.net)}.
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
