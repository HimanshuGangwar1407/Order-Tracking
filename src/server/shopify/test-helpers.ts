/** Test helpers (not a test file): a Shopify order node and an in-memory stand-in for supabase-js. */
/** An order shaped like the 2026-10 GraphQL Admin API returns it (fields we query). */
export function orderNode(over: Record<string, unknown> = {}) {
  return {
    id: "gid://shopify/Order/5800000000001",
    name: "#1001",
    createdAt: "2026-12-01T05:30:00Z",
    updatedAt: "2026-12-01T06:00:00Z",
    cancelledAt: null,
    displayFinancialStatus: "PENDING",
    displayFulfillmentStatus: "UNFULFILLED",
    paymentGatewayNames: ["Cash on Delivery (COD)"],
    currencyCode: "INR",
    tags: ["whatsapp"],
    note: "Call before delivery",
    email: "asha@example.com",
    phone: null,
    currentSubtotalPriceSet: { shopMoney: { amount: "1398.0" } },
    currentTotalPriceSet: { shopMoney: { amount: "1447.0", currencyCode: "INR" } },
    totalOutstandingSet: { shopMoney: { amount: "1447.0" } },
    customer: { firstName: "Asha", lastName: "Rao", defaultEmailAddress: { emailAddress: "asha@example.com" }, defaultPhoneNumber: { phoneNumber: "+919876543210" } },
    shippingAddress: { name: "Asha Rao", firstName: "Asha", lastName: "Rao", phone: "+91 98765 43210", address1: "12 MG Road", address2: "Near Metro", city: "Bengaluru", province: "Karnataka", zip: "560 001", countryCodeV2: "IN" },
    lineItems: {
      nodes: [
        { id: "gid://shopify/LineItem/11", title: "Dutchcal Gold", variantTitle: "1 L", sku: "DCG-1L", quantity: 2, requiresShipping: true, originalUnitPriceSet: { shopMoney: { amount: "599.0" } }, weight: { unit: "GRAMS", value: 1100 } },
        { id: "gid://shopify/LineItem/12", title: "Measuring cup", variantTitle: "Default Title", sku: "CUP", quantity: 1, requiresShipping: true, originalUnitPriceSet: { shopMoney: { amount: "200.0" } }, weight: { unit: "KILOGRAMS", value: 0.15 } },
        { id: "gid://shopify/LineItem/13", title: "Gift card", variantTitle: null, sku: null, quantity: 1, requiresShipping: false, originalUnitPriceSet: { shopMoney: { amount: "100.0" } }, weight: null },
      ],
    },
    ...over,
  };
}

// ---------------------------------------------------------------- sync with an in-memory database
export type Row = Record<string, unknown>;
/** Just enough of supabase-js for the sync code: filters, upsert, single/maybeSingle. */
export function fakeDb(tables: Record<string, Row[]>) {
  let ids = 0;
  const from = (table: string) => {
    const rows = (tables[table] ??= []);
    let op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: Row | Row[] | null = null;
    let conflict: string | null = null;
    const filters: ((r: Row) => boolean)[] = [];
    let limit = Infinity;
    const b: Record<string, unknown> = {};
    const chain = (fn: () => void) => () => (fn(), b);
    b.select = chain(() => undefined);
    b.insert = (p: Row | Row[]) => ((op = "insert"), (payload = p), b);
    b.upsert = (p: Row, o?: { onConflict?: string }) => ((op = "upsert"), (payload = p), (conflict = o?.onConflict ?? "id"), b);
    b.update = (p: Row) => ((op = "update"), (payload = p), b);
    b.delete = () => ((op = "delete"), b);
    b.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), b);
    b.neq = (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b);
    b.is = (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b);
    b.in = (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b);
    b.gte = (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), b);
    b.order = () => b;
    b.limit = (n: number) => ((limit = n), b);
    const run = () => {
      const match = () => rows.filter((r) => filters.every((f) => f(r)));
      if (op === "insert") {
        const list = (Array.isArray(payload) ? payload : [payload!]).map((r) => ({ id: `id-${++ids}`, ...r }));
        rows.push(...list);
        return { data: list, error: null };
      }
      if (op === "upsert") {
        const p = payload as Row;
        const hit = rows.find((r) => r[conflict!] === p[conflict!]);
        if (hit) Object.assign(hit, p);
        else rows.push({ id: `id-${++ids}`, shipment_id: null, ...p });
        return { data: [hit ?? rows.at(-1)!], error: null };
      }
      if (op === "update") {
        for (const r of match()) Object.assign(r, payload);
        return { data: null, error: null };
      }
      if (op === "delete") {
        const keep = rows.filter((r) => !filters.every((f) => f(r)));
        rows.length = 0;
        rows.push(...keep);
        return { data: null, error: null };
      }
      return { data: match().slice(0, limit), error: null };
    };
    b.single = async () => {
      const r = run();
      return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: null };
    };
    b.maybeSingle = b.single;
    b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad);
    return b;
  };
  return { from } as never;
}

