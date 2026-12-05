import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";
import { adminDb, fitsWidth, RUN_FILE, signIn, type RunInfo } from "./support";

const info = () => JSON.parse(readFileSync(RUN_FILE, "utf8")) as RunInfo;

test.describe.configure({ mode: "serial" });

test.describe("Admin", () => {
  test.beforeEach(async ({ page }) => {
    const i = info();
    await signIn(page, i.admin.email, i.password);
  });

  test("dashboard shows KPIs, charts and live status", async ({ page }) => {
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    await expect(page.getByText(/Total shipments|No shipments yet/).first()).toBeVisible();
    await page.getByRole("link", { name: "7 days" }).click();
    await expect(page).toHaveURL(/range=7d/);
  });

  test("create a shipment (draft) with a product and batch", async ({ page }) => {
    const i = info();
    await page.goto("/shipments/new");
    const courier = page.getByRole("combobox", { name: "Courier" });
    await courier.selectOption({ index: 1 });
    await page.getByLabel(/Save as draft/).check();
    await page.getByLabel("Contact name").fill(`E2E ${i.run} Customer`);
    await page.getByLabel("Phone").fill("+91 9000000001");
    await page.getByLabel("Address", { exact: true }).fill("1 Test Road");
    await page.getByLabel("City").fill("Pune");
    await page.getByLabel("State").fill("Maharashtra");
    await page.getByLabel("PIN / postal code").fill("411001");
    await page.getByLabel("Order no.").fill(`E2E-${i.run}-1`);
    await page.getByLabel("Weight (kg)").fill("1.2");
    await page.getByLabel("SKU").first().fill(`E2E-${i.run}-SKU`);
    await page.getByLabel("Product name").first().fill("E2E test product");
    await page.getByLabel("Batch / lot no.").first().fill(`E2E-${i.run}-B1`);
    await page.getByRole("button", { name: "Save draft" }).click();
    await page.waitForURL(/\/shipments\/[0-9a-f-]{36}/);
    await expect(page.getByText(`Order E2E-${i.run}-1`)).toBeVisible();
    await expect(page.getByText(`E2E-${i.run}-B1`)).toBeVisible();
  });

  test("bulk import from CSV with preview", async ({ page }) => {
    const i = info();
    const { data: c } = await adminDb().from("couriers").select("name").eq("is_enabled", true).neq("adapter_key", "mock").limit(1).single();
    const file = join(tmpdir(), `e2e-${i.run}.csv`);
    writeFileSync(
      file,
      [
        "Order No,Courier,Customer Name,Address,City,State,PIN Code,SKU,Product Name,Batch No,Qty",
        `E2E-${i.run}-IMP1,${c!.name},E2E ${i.run} Import,2 Test Road,Pune,Maharashtra,411001,E2E-${i.run}-SKU,E2E product,E2E-${i.run}-B2,3`,
        `E2E-${i.run}-IMP2,${c!.name},E2E ${i.run} Import,3 Test Road,Delhi,Delhi,110001,E2E-${i.run}-SKU,E2E product,E2E-${i.run}-B2,1`,
      ].join("\n"),
    );
    await page.goto("/shipments/import");
    await page.getByLabel("Spreadsheet file").setInputFiles(file);
    await page.getByRole("button", { name: "Check file" }).click();
    await expect(page.getByText(/2\s*shipments ready/)).toBeVisible();
    await page.getByRole("button", { name: "Import 2 shipments" }).click();
    await expect(page.getByText(/2 shipments imported/)).toBeVisible();
  });

  test("import a courier report with column mapping, twice, without duplicates", async ({ page }) => {
    const i = info();
    const { data: c } = await adminDb().from("couriers").select("id").eq("adapter_key", "delhivery").single();
    const file = join(tmpdir(), `e2e-report-${i.run}.csv`);
    // Headers as a courier export might name them (mapping is guessed, then saved for next time).
    writeFileSync(
      file,
      [
        "Waybill,Order ID,Consignee Name,Destination City,Pincode,Product Description,Quantity,Payment Mode,COD Amount",
        `E2E${i.run}R1,E2E-${i.run}-R1,E2E ${i.run} Report,Pune,411001,E2E product,2,COD,499`,
        `E2E${i.run}R2,E2E-${i.run}-R2,E2E ${i.run} Report,Delhi,110001,E2E product,1,Prepaid,`,
      ].join("\n"),
    );
    for (const round of [1, 2]) {
      await page.goto(`/couriers/${c!.id}/report`, { waitUntil: "networkidle" });
      await page.getByLabel("Courier report file").setInputFiles(file);
      await expect(page.getByText(/2\s*shipments in 2 rows/)).toBeVisible();
      await page.getByRole("button", { name: "Import 2 shipments" }).click();
      await expect(page.getByText(round === 1 ? /2 new shipments imported, 0 updated/ : /0 new shipments imported, 2 updated/)).toBeVisible({ timeout: 60_000 });
    }
    const { count } = await adminDb().from("shipments").select("id", { count: "exact", head: true }).like("order_no", `E2E-${i.run}-R%`);
    expect(count).toBe(2);
  });

  test("upload a COD remittance report twice: one remittance, shipments linked, no duplicates", async ({ page }) => {
    const i = info();
    const { data: c } = await adminDb().from("couriers").select("id, name").eq("adapter_key", "delhivery").single();
    const file = join(tmpdir(), `e2e-remittance-${i.run}.csv`);
    // Uses the two shipments the report test above created (AWBs E2E<run>R1 and R2).
    writeFileSync(
      file,
      [
        "Remittance ID,UTR No,Remittance Date,AWB Number,COD Amount,Freight Charges,COD Charges",
        `E2E-${i.run}-REM,UTR${i.run}X,28-11-2026,E2E${i.run}R1,499,40,10`,
        `E2E-${i.run}-REM,UTR${i.run}X,28-11-2026,E2E${i.run}NOTINAPP,100,0,0`,
      ].join("\n"),
    );
    for (const round of [1, 2]) {
      await page.goto(`/cod-remittance/upload?courier=${c!.id}`, { waitUntil: "networkidle" });
      await page.getByLabel("Remittance report file").setInputFiles(file);
      await expect(page.getByText(/1\s*remittance with\s*2\s*shipment lines/)).toBeVisible();
      await expect(page.getByText(/gross ₹599(\.00)?, deductions ₹50(\.00)?, net ₹549(\.00)?/)).toBeVisible();
      await page.getByRole("button", { name: "Import 1 remittance" }).click();
      await expect(page.getByText(round === 1 ? /1 new remittance, 0 updated/ : /0 new remittances, 1 updated/)).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/1 AWB is not in the app/)).toBeVisible();
    }
    const db = adminDb();
    const { data: rems } = await db.from("remittances").select("id, net_amount, utr").eq("remittance_ref", `E2E-${i.run}-REM`);
    expect(rems).toHaveLength(1);
    expect(Number(rems![0]!.net_amount)).toBe(549);
    const { count: items } = await db.from("remittance_items").select("id", { count: "exact", head: true }).eq("remittance_id", rems![0]!.id);
    expect(items).toBe(2);
    const { data: cod } = await db.from("cod_records").select("status, utr, remitted_amount, shipment:shipments!inner(awb)").eq("shipment.awb", `E2E${i.run}R1`).single();
    expect(cod).toMatchObject({ status: "REMITTED", utr: `UTR${i.run}X` });
    await page.goto(`/cod-remittance/${rems![0]!.id}`);
    await expect(page.getByText(`E2E${i.run}NOTINAPP`)).toBeVisible();
    await expect(page.getByRole("link", { name: `E2E${i.run}R1` })).toBeVisible();
  });

  test("track several AWBs at once and open a shipment", async ({ page }) => {
    const { data } = await adminDb().from("shipments").select("awb").eq("is_demo", true).not("awb", "is", null).limit(2);
    test.skip(!data || data.length < 2, "needs demo data (npm run seed:demo)");
    await page.goto("/track");
    await page.getByLabel("References").fill(`${data![0]!.awb}\n${data![1]!.awb}\nNOPE00000`);
    await page.getByRole("button", { name: "Track", exact: true }).click();
    await expect(page.getByText("2 shipments found")).toBeVisible();
    await expect(page.getByText(/Not found \(1\)/)).toBeVisible();
    await page.getByRole("link", { name: data![0]!.awb! }).click();
    await expect(page.getByRole("heading", { name: data![0]!.awb! })).toBeVisible();
    await expect(page.getByText("Tracking history")).toBeVisible();
  });

  test("resolve an exception", async ({ page }) => {
    await page.goto("/exceptions");
    const first = page.locator("ul li a[href*='/exceptions?']").first();
    test.skip((await first.count()) === 0, "no open exceptions");
    await first.click();
    await expect(page.getByText("Follow up on")).toBeVisible();
    await page.getByRole("combobox", { name: "Status" }).last().selectOption("RESOLVED");
    await page.getByRole("combobox", { name: "Resolution reason" }).selectOption({ index: 1 });
    await page.getByRole("button", { name: "Resolve" }).click();
    await expect(page.getByText("Exception resolved.")).toBeVisible();
  });

  test("trace a batch and export it", async ({ page }) => {
    const i = info();
    await page.goto(`/trace?q=E2E-${i.run}-B2&exact=1`);
    await expect(page.getByText("By product and batch")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Excel" }).click();
    expect((await download).suggestedFilename()).toMatch(/product-trace.*\.xlsx$/);
  });

  test("export a report", async ({ page }) => {
    await page.goto("/reports?type=courier");
    await expect(page.getByRole("heading", { name: "Courier performance" })).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "PDF" }).click();
    expect((await download).suggestedFilename()).toMatch(/courier-performance.*\.pdf$/);
  });

  test("public tracking page works signed out and shows no personal data", async ({ browser }) => {
    // Any shipment with an AWB (the report test above created some); prefer one with personal data.
    const { data: rows } = await adminDb().from("shipments").select("public_token, awb, ship_to_phone, ship_to_name").not("awb", "is", null).order("ship_to_phone", { nullsFirst: false }).limit(1);
    const data = rows?.[0];
    test.skip(!data, "needs a shipment with an AWB");
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(`/track/${data!.public_token}`);
    await expect(page.getByText("Tracking number")).toBeVisible();
    await expect(page.getByText(data!.awb!)).toBeVisible();
    const html = await page.content();
    for (const personal of [data!.ship_to_phone, data!.ship_to_name]) if (personal) expect(html).not.toContain(personal);
    await ctx.close();
  });

  test("add a user with a password, then set a new one (no emails, password never logged)", async ({ page, browser }) => {
    const i = info();
    const email = `e2e-${i.run}-added@example.com`;
    const first = `First-${i.run}-Pw1`;
    const second = `Second-${i.run}-Pw2`;
    await page.goto("/users");
    await page.getByLabel("Name").first().fill(`E2E ${i.run} Added`);
    await page.getByLabel("Email").first().fill(email);
    await page.getByLabel("Role").first().selectOption("sales");
    await page.getByLabel("Password", { exact: true }).fill(first);
    await page.getByRole("button", { name: "Add user" }).click();
    await expect(page.getByText(`${email} can now sign in with the password you set`)).toBeVisible();

    const signInAs = async (password: string) => {
      const ctx = await browser.newContext();
      const p = await ctx.newPage();
      await p.goto("/login");
      await p.fill("#email", email);
      await p.fill("#password", password);
      await p.click("button[type=submit]");
      const ok = await p.waitForURL(/\/dashboard/, { timeout: 15_000 }).then(() => true, () => false);
      await ctx.close();
      return ok;
    };
    expect(await signInAs(first)).toBe(true);

    await page.reload();
    const row = page.locator("tr", { hasText: email });
    await row.getByRole("button", { name: "Set password" }).click();
    await row.getByLabel(`New password for ${email}`).fill(second);
    await row.getByRole("button", { name: "Save password" }).click();
    await expect(row.getByText("New password set.")).toBeVisible();
    expect(await signInAs(first)).toBe(false);
    expect(await signInAs(second)).toBe(true);

    const { data: logged } = await adminDb().from("audit_log").select("action, meta, before, after").eq("actor_id", i.admin.id);
    const text = JSON.stringify(logged);
    expect(text).toContain("user.password_set");
    expect(text).not.toContain(first);
    expect(text).not.toContain(second);
  });

  test("login has no self-service reset: it points to an administrator", async ({ browser }) => {
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto("/login?reset=1");
    await expect(p.getByText(/Ask an administrator/)).toBeVisible();
    await expect(p.getByRole("button", { name: /reset link/i })).toHaveCount(0);
    await ctx.close();
  });

  // Bookings are real (no test mode): these tests stop at the confirmation dialog and cancel it.
  test("send a parcel: pickup address, live rates, confirm dialog (cancelled, nothing booked)", async ({ page }) => {
    test.setTimeout(240_000);
    const i = info();
    const db = adminDb();

    // 1. Pickup address, linked to each courier (only recorded in the app: nothing is created at the courier).
    await page.goto("/settings/pickup-addresses", { waitUntil: "networkidle" });
    const form = page.locator("form", { has: page.getByRole("button", { name: "Add pickup address" }) });
    await form.getByLabel("Name (shown to couriers)").fill(`E2E ${i.run} WH`);
    await form.getByLabel("Contact person").fill("E2E Contact");
    await form.getByLabel("Phone").fill("9876543210");
    await form.getByLabel("Address", { exact: true }).fill("Plot 4, Industrial Area");
    await form.getByLabel("City").fill("Roorkee");
    await form.getByLabel("State").fill("Uttarakhand");
    await form.getByLabel("PIN code").fill("247661");
    await form.getByLabel("GSTIN").fill("05ABCDE1234F1Z5");
    await form.getByRole("button", { name: "Add pickup address" }).click();
    await expect(page.getByText("Pickup address added.")).toBeVisible();
    await page.reload({ waitUntil: "networkidle" });
    const card = page.locator("div.rounded-xl", { hasText: `E2E ${i.run} WH` }).first();
    const links = await card.getByRole("button", { name: "Link existing" }).all();
    expect(links.length).toBeGreaterThan(0);
    for (const b of links) {
      await b.click();
      const box = card.locator("form").filter({ has: page.getByRole("button", { name: "Link", exact: true }) }).first();
      // Shipway lists its existing warehouses (loaded after opening); the others take a typed reference.
      const select = card.locator("select");
      const hasList = await select.waitFor({ timeout: 5_000 }).then(() => true, () => false);
      if (hasList) await select.selectOption({ index: 1 });
      else await box.locator("input").fill(`E2E ${i.run} WH`);
      await box.getByRole("button", { name: "Link", exact: true }).click();
      await expect(card.getByText(/^Linked to /).first()).toBeVisible();
    }

    // 2. Parcel → live rates (COD) → confirmation dialog warns it's real → Cancel.
    await page.goto("/send", { waitUntil: "networkidle" });
    const pickupSelect = page.getByLabel("Pickup address");
    await pickupSelect.selectOption((await pickupSelect.locator("option", { hasText: `E2E ${i.run} WH` }).getAttribute("value"))!);
    await page.getByLabel("Name *").fill(`E2E ${i.run} Receiver`);
    await page.getByLabel("Phone *").fill("9876543210");
    await page.getByLabel("PIN code *").fill("110001");
    await expect(page.getByLabel("City *")).not.toHaveValue("", { timeout: 20_000 }); // filled from the PIN
    await page.getByLabel("Address *").fill("12 MG Road, Connaught Place");
    await page.getByLabel("SKU").first().fill(`E2E-${i.run}-SKU`);
    await page.getByLabel("Product name").first().fill("E2E product");
    await page.getByLabel("Unit value (₹)").first().fill("499");
    await page.getByLabel("Dead weight (kg) *").fill("1.2");
    await page.getByLabel("Length (cm)").fill("20");
    await page.getByLabel("Width (cm)").fill("15");
    await page.getByLabel("Height (cm)").fill("10");
    await page.getByLabel("Category of goods").fill("Nutritional supplements");
    await page.getByLabel("Payment").selectOption("COD");
    await page.getByLabel("COD amount (₹) *").fill("499");
    await page.getByLabel("Order no.").fill(`E2E-${i.run}-P1`);
    await page.getByRole("button", { name: "Compare rates" }).click();
    await expect(page.getByText(/options? for .* 110001/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText("Cheapest").first()).toBeVisible();
    await page.getByRole("button", { name: "Choose" }).first().click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByRole("heading", { name: "Book this shipment?" })).toBeVisible();
    await expect(dialog.getByText(/This is a real booking/)).toBeVisible();
    await expect(dialog.getByText(/₹/).first()).toBeVisible(); // the price is shown
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    const { count } = await db.from("shipments").select("id", { count: "exact", head: true }).eq("order_no", `E2E-${i.run}-P1`);
    expect(count).toBe(0);
  });

  test("shopify orders: an unshipped order opens Send a Parcel pre-filled; rates compared; booking cancelled", async ({ page }) => {
    test.setTimeout(120_000);
    const i = info();
    const name = `#E2E-${i.run}`;
    const db = adminDb();
    // An order as the Shopify sync saves it (the store itself isn't needed for this test).
    const { data: o, error } = await db
      .from("shopify_orders")
      .insert({ shopify_id: 9_000_000_000_000 + (Date.now() % 1_000_000), name, ordered_at: new Date().toISOString(), shopify_updated_at: new Date().toISOString(), payment_type: "COD", total: 1447, cod_amount: 1447, financial_status: "PENDING", fulfillment_status: "UNFULFILLED", customer_name: `E2E ${i.run} Shopify Buyer`, phone: "9876543210", email: "buyer@example.com", address1: "12 MG Road, Near Metro", city: "Bengaluru", state: "Karnataka", postal_code: "560001", country: "IN", total_weight_kg: 2.35 })
      .select("id")
      .single();
    expect(error).toBeNull();
    await db.from("shopify_order_items").insert([
      { order_id: o!.id, shopify_line_id: 1, product_title: "Dutchcal Gold", variant_title: "1 L", sku: `E2E-${i.run}-DCG`, quantity: 2, unit_price: 599, unit_weight_kg: 1.1 },
      { order_id: o!.id, shopify_line_id: 2, product_title: "Measuring cup", sku: `E2E-${i.run}-CUP`, quantity: 1, unit_price: 200, unit_weight_kg: 0.15 },
    ]);

    await page.goto(`/shopify-orders?q=${encodeURIComponent(name)}`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Shopify Orders", exact: true })).toBeVisible();
    const row = page.locator("tr", { hasText: name });
    await expect(row).toBeVisible();
    await expect(row.getByText("Unshipped")).toBeVisible();
    await expect(row.getByText(/COD ₹1,447/)).toBeVisible();
    await row.getByRole("link", { name: "Ship this order" }).click();

    await expect(page).toHaveURL(/\/send\?shopify_order=/);
    await expect(page.getByText(`Shipping Shopify order ${name}`, { exact: false })).toBeVisible();
    await expect(page.getByLabel("Name *")).toHaveValue(`E2E ${i.run} Shopify Buyer`);
    await expect(page.getByLabel("PIN code *")).toHaveValue("560001");
    await expect(page.getByLabel("Dead weight (kg) *")).toHaveValue("2.35");
    await expect(page.getByLabel("Payment")).toHaveValue("COD");
    await expect(page.getByLabel("COD amount (₹) *")).toHaveValue("1447");
    await expect(page.getByLabel("Order no.")).toHaveValue(`E2E-${i.run}`);
    await expect(page.getByLabel("SKU").nth(1)).toHaveValue(`E2E-${i.run}-CUP`);
    // A box preset fills the size; volumetric 30×25×15/5000 = 2.25 kg < 2.35 kg dead weight.
    await page.getByLabel("Box preset").selectOption({ label: "Medium (30 × 25 × 15 cm)" });
    await expect(page.getByLabel("Length (cm)")).toHaveValue("30");
    await expect(page.getByText(/Chargeable weight 2\.35 kg/)).toBeVisible();
    await page.getByLabel("Category of goods").fill("Nutritional supplements");
    const pickupSelect = page.getByLabel("Pickup address");
    await pickupSelect.selectOption((await pickupSelect.locator("option", { hasText: `E2E ${i.run} WH` }).getAttribute("value"))!);

    await page.getByRole("button", { name: "Compare rates" }).click();
    await expect(page.getByText(/options? for .* 560001/)).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("columnheader", { name: "Mode" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "COD" })).toBeVisible();
    await expect(page.getByText("Cheapest").first()).toBeVisible();
    // Fresh, or from the 10-minute cache when another run asked for the same route moments ago.
    await expect(page.getByText(/Live rates, just fetched\.|Rates from .* ago/)).toBeVisible();
    // Again within 10 minutes: served from the cache, with a way to refresh.
    await page.getByRole("button", { name: "Edit parcel" }).click();
    await page.getByRole("button", { name: "Compare rates" }).click();
    await expect(page.getByText(/Rates from .* ago/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Refresh rates" })).toBeVisible();

    await page.getByRole("button", { name: "Choose" }).first().click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText(/This is a real booking/)).toBeVisible();
    await expect(dialog.getByText(/COD ₹1,447/)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    const { data: after } = await db.from("shopify_orders").select("shipment_id").eq("id", o!.id).single();
    expect(after!.shipment_id).toBeNull(); // nothing booked
  });

  test("send a parcel: a PIN no courier serves gets a clear message", async ({ page }) => {
    const i = info();
    await page.goto("/send", { waitUntil: "networkidle" });
    const pickupSelect = page.getByLabel("Pickup address");
    await pickupSelect.selectOption((await pickupSelect.locator("option", { hasText: `E2E ${i.run} WH` }).getAttribute("value"))!);
    await page.getByLabel("Name *").fill("Nobody");
    await page.getByLabel("Phone *").fill("9876543210");
    await page.getByLabel("PIN code *").fill("999999");
    await page.getByLabel("Address *").fill("Nowhere Road 1");
    await page.getByLabel("City *").fill("Nowhere");
    await page.getByLabel("SKU").first().fill("X");
    await page.getByLabel("Dead weight (kg) *").fill("1");
    await page.getByLabel("Declared value (₹)").fill("100");
    await page.getByRole("button", { name: "Compare rates" }).click();
    await expect(page.getByText("No courier can take this parcel.")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/Not serviceable:/).first()).toBeVisible();
  });

  test("bulk booking: rates for each parcel, confirmation with the total (cancelled, nothing booked)", async ({ page }) => {
    test.setTimeout(240_000);
    const i = info();
    const file = join(tmpdir(), `e2e-bulk-${i.run}.csv`);
    writeFileSync(
      file,
      [
        "order_no,receiver_name,phone,address,city,pin,sku,product,qty,unit_value,weight_kg,length_cm,width_cm,height_cm,payment,cod_amount,category",
        `E2E-${i.run}-B1,E2E ${i.run} Bulk One,9876543210,12 MG Road,New Delhi,110001,E2E-${i.run}-SKU,E2E product,2,250,1.2,20,15,10,COD,500,Nutritional supplements`,
        `E2E-${i.run}-B2,E2E ${i.run} Bulk Two,9876500000,4 Park Street,Kolkata,700016,E2E-${i.run}-SKU,E2E product,1,300,0.8,15,10,10,Prepaid,,Nutritional supplements`,
      ].join("\n"),
    );
    await page.goto("/send/bulk", { waitUntil: "networkidle" });
    await page.getByLabel("Pickup address").selectOption({ label: `E2E ${i.run} WH` });
    await page.getByLabel("Bulk booking file").setInputFiles(file);
    await expect(page.getByText(/2 parcels · 0 with errors/)).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Get rates for all" }).click();
    await expect(page.getByText(/2 quoted/)).toBeVisible({ timeout: 120_000 });
    await page.getByRole("button", { name: /^Book 2 parcels/ }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText(/Real bookings: about ₹/)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText(/0 booked/)).toBeVisible();
    const { count } = await adminDb().from("shipments").select("id", { count: "exact", head: true }).like("order_no", `E2E-${i.run}-B%`);
    expect(count).toBe(0);
  });

  test("analytics: Shopify sales + courier delivery data, channels, returns apart, drill-down, data check, exports", async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto("/analytics?preset=30d", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Analytics", exact: true })).toBeVisible();
    for (const s of ["Sales", "Forward delivery cost", "Returns", "Result"]) await expect(page.getByRole("heading", { name: s, exact: true }), s).toBeVisible();
    // Card labels are followed by the "i" formula marker; the value is the next paragraph.
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    const cardLabel = (label: string) => page.locator("p", { hasText: new RegExp("^" + esc(label) + "i?$") });
    const cardValue = async (label: string) => Number(((await cardLabel(label).first().locator("xpath=following-sibling::p[1]").textContent()) ?? "").replace(/[^\d.-]/g, ""));
    for (const label of ["Total orders", "Gross sales", "Discounts", "Net sales", "Refunds", "Fulfilled orders", "Delivered", "In transit", "Cancelled", "Forward freight", "COD charges", "Other charges", "GST on charges", "Total forward delivery cost", "Delivery cost % of net sales", "Returned orders", "Returned units", "Returned product value", "RTO charges", "Reverse pickup charges", "Total return delivery charges", "Return % (orders)", "Return % (value)", "Net realisation", "Delivery ROI %", "Address issues"]) await expect(cardLabel(label).first(), label).toBeVisible();
    await expect(page.getByLabel(/How it's calculated: Net sales − refunds − RTO value not received − forward delivery cost − return charges/)).toHaveCount(1);
    await expect(page.getByLabel(/How it's calculated: Σ original unit price × quantity ordered\. Source: Shopify/)).toHaveCount(1);
    for (const title of ["Net sales vs delivery cost", "Where the charges go", "Delivery ROI % trend", "Website vs direct / phone", "Product sales", "Returns by product", "By courier", "Orders"]) await expect(page.getByRole("heading", { name: title, exact: true }), title).toBeVisible();
    expect(await page.locator("main").innerText()).not.toMatch(/product cost|cost price|COGS|margin|gross profit|net profit/i);

    // Channels split every number: website + direct = all.
    const all = { orders: await cardValue("Total orders"), net: await cardValue("Net sales"), cost: await cardValue("Total forward delivery cost") };
    await page.goto("/analytics?preset=30d&channel=WEBSITE", { waitUntil: "networkidle" });
    const w = { orders: await cardValue("Total orders"), net: await cardValue("Net sales"), cost: await cardValue("Total forward delivery cost") };
    await page.goto("/analytics?preset=30d&channel=DIRECT", { waitUntil: "networkidle" });
    const d = { orders: await cardValue("Total orders"), net: await cardValue("Net sales"), cost: await cardValue("Total forward delivery cost") };
    expect(w.orders + d.orders).toBe(all.orders);
    expect(Math.abs(w.net + d.net - all.net)).toBeLessThanOrEqual(2); // cards are rounded to ₹1
    expect(Math.abs(w.cost + d.cost - all.cost)).toBeLessThanOrEqual(2);

    // A card opens the orders behind it.
    await page.goto("/analytics?preset=30d", { waitUntil: "networkidle" });
    const delivered = await cardValue("Delivered");
    await cardLabel("Delivered").first().click();
    await expect(page).toHaveURL(/show=delivered/);
    await expect(page.getByRole("heading", { name: "Delivered orders", exact: true })).toBeVisible();
    await expect(page.getByText(new RegExp(`^${delivered.toLocaleString("en-IN")} orders?$`))).toBeVisible();

    // Sort and search in the order list; the address badge opens Shopify vs courier.
    await page.goto("/analytics?preset=30d&channel=WEBSITE", { waitUntil: "networkidle" });
    const roiHeader = page.getByRole("columnheader", { name: "ROI %", exact: true });
    await roiHeader.getByRole("button").click();
    await expect(roiHeader).toHaveAttribute("aria-sort", "descending");
    const badge = page.locator("#orders table button[aria-expanded]").first();
    if (await badge.count()) {
      await badge.click();
      await expect(page.getByRole("columnheader", { name: "Shopify (shipping address)" }).or(page.getByText(/no consignee details yet/))).toBeVisible();
    }
    await page.getByLabel("Search orders").fill("zzzz-no-such-order");
    await expect(page.getByText("No orders match.")).toBeVisible();

    // Exports: every column, no product cost; the whole view as one workbook.
    const csv = await (await page.request.get("/api/exports/analytics?view=orders&format=csv&preset=30d")).text();
    const header = csv.split(/\r?\n/)[0]!;
    for (const h of ["Order", "Channel", "Order date", "Status", "Address", "AWB", "Gross sales (₹)", "Discounts (₹)", "Net sales (₹)", "Shipping charged (₹)", "Refunds (₹)", "RTO value not received (₹)", "Forward freight (₹)", "COD charges (₹)", "Other charges (₹)", "GST on forward charges (₹)", "Forward delivery cost (₹)", "RTO charges incl. GST (₹)", "Reverse pickup incl. GST (₹)", "Gateway / Shopify fees incl. GST (₹)", "Total charges (₹)", "Net realisation (₹)", "Delivery ROI %", "Charges"]) expect(header, h).toContain(h);
    expect(csv).not.toMatch(/product cost|margin|profit/i);
    const xlsx = await page.request.get("/api/exports/analytics?view=all&format=xlsx&preset=30d");
    expect(xlsx.status()).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await xlsx.body()) as unknown as ArrayBuffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Summary", "Sales vs delivery cost", "Product sales", "Returns by product", "By courier", "Orders"]);
    expect(wb.getWorksheet("Orders")!.rowCount - 1).toBe(csv.trim().split(/\r?\n/).length - 1);
    expect(wb.worksheets.map((s) => s.getSheetValues().flat().join(" ")).join(" ")).not.toMatch(/product cost|margin|profit/i);
    expect((await page.request.get("/api/exports/report?type=analytics_monthly&format=csv")).status()).toBe(200);

    // Data check, product mapping and the sync page.
    await page.goto("/analytics/data-check?tab=matched", { waitUntil: "networkidle" });
    for (const tab of ["Matched", "Probable", "Unmatched courier shipments", "Fulfilled, no courier shipment", "Duplicates"]) await expect(page.getByRole("link", { name: new RegExp(`^${esc(tab)} \\(\\d+\\)$`) })).toBeVisible();
    await page.getByRole("link", { name: /^Unmatched courier shipments/ }).click();
    await expect(page).toHaveURL(/tab=unmatched/);
    await page.goto("/analytics/products", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Map phone-order products" })).toBeVisible();
    await page.goto("/analytics/sync", { waitUntil: "networkidle" });
    await expect(page.getByRole("button", { name: "Rebuild analytics data" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sync log" })).toBeVisible();
    for (const path of ["/settings/products", "/settings/costs"]) expect((await page.request.get(path)).status(), path).toBe(404);
  });

  test("settings save", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Save tracking settings" }).click();
    await expect(page.getByText("Tracking settings saved.")).toBeVisible();
  });

  test("analytics settings: gateway fee feeds the selling charges (restored afterwards)", async ({ page }) => {
    const db = adminDb();
    const { data: before } = await db.from("app_settings").select("gateway_fee_percent, gateway_fixed_fee").single();
    try {
      await page.goto("/settings#analytics");
      await page.getByLabel("Payment gateway fee (%)").fill("2");
      await page.getByLabel("Gateway fixed fee (₹ per order)").fill("3");
      await page.getByRole("button", { name: "Save analytics settings" }).click();
      await expect(page.getByText("Analytics settings saved.")).toBeVisible();
      await page.goto("/analytics?preset=30d&payment=PREPAID", { waitUntil: "networkidle" });
      const value = async (label: string) => Number(((await page.locator("p", { hasText: new RegExp("^" + label + "i?$") }).first().locator("xpath=following-sibling::p[1]").textContent()) ?? "").replace(/[^\d.-]/g, ""));
      const orders = await value("Total orders");
      // Prepaid orders now carry 2 % + ₹3 (+ GST): at least ₹3 of fees per order.
      expect(orders).toBeGreaterThan(0);
      expect(await value("Gateway / Shopify fees")).toBeGreaterThanOrEqual(3 * orders);
      await expect(page.getByText(/Payment gateway and Shopify fees are 0 %/)).toHaveCount(0);
    } finally {
      await db.from("app_settings").update({ gateway_fee_percent: before!.gateway_fee_percent, gateway_fixed_fee: before!.gateway_fixed_fee }).eq("id", true);
    }
  });

  test("every main page fits a phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/dashboard", "/shipments", "/shipments/new", "/track", "/exceptions", "/trace", "/send", "/send/bulk", "/shopify-orders", "/shopify-orders?status=all", "/settings/integrations/shopify", "/settings/boxes", "/settings/pickup-addresses", "/analytics", "/analytics?preset=custom&from=2026-10-01&to=2026-12-31&grain=week", "/analytics?channel=DIRECT&show=returns", "/analytics/import", "/analytics/data-check", "/analytics/data-check?tab=unmatched", "/analytics/products", "/analytics/sync", "/cod-remittance", "/cod-remittance/upload", "/cod-returns", "/couriers", "/reports", "/notifications", "/settings", "/users", "/audit"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      expect(await fitsWidth(page), `${path} scrolls sideways on mobile`).toBe(true);
    }
  });

  test("remove demo data (only with E2E_REMOVE_DEMO=1)", async ({ page }) => {
    test.skip(process.env.E2E_REMOVE_DEMO !== "1", "set E2E_REMOVE_DEMO=1 to remove demo data");
    await page.goto("/settings");
    await page.getByRole("button", { name: "Remove demo data" }).click();
    await page.getByRole("alertdialog").getByRole("textbox").fill("REMOVE");
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText(/Demo data removed:/)).toBeVisible({ timeout: 60_000 });
    const { count } = await adminDb().from("shipments").select("id", { count: "exact", head: true }).eq("is_demo", true);
    expect(count).toBe(0);
  });
});

test.describe("Management (view only)", () => {
  test.beforeEach(async ({ page }) => {
    const i = info();
    await signIn(page, i.management.email, i.password);
  });

  test("can read everything but change nothing", async ({ page }) => {
    for (const path of ["/dashboard", "/shipments", "/track", "/exceptions", "/trace", "/cod-remittance", "/cod-returns", "/reports", "/audit"]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBe(200);
    }
    await page.goto("/shipments");
    await expect(page.getByRole("link", { name: "New shipment" })).toHaveCount(0);
    for (const path of ["/settings", "/users", "/couriers", "/notifications", "/shipments/new", "/cod-remittance/upload", "/cod-remittance/bank"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/dashboard/);
    }
    await page.goto("/exceptions");
    const first = page.locator("ul li a[href*='/exceptions?']").first();
    if (await first.count()) {
      await first.click();
      await expect(page.getByText(/View only/)).toBeVisible();
    }
  });

  test("can compare rates on Send a Parcel but not book, bulk book or manage pickup addresses", async ({ page }) => {
    const res = await page.goto("/send");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Send a Parcel" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Book many parcels from a CSV" })).toHaveCount(0);
    for (const path of ["/send/bulk", "/settings/pickup-addresses"]) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/dashboard/);
    }
  });
});

test.describe("Sales (no costs)", () => {
  test.beforeEach(async ({ page }) => {
    const i = info();
    await signIn(page, i.sales.email, i.password);
  });

  test("doesn't see delivery and selling charges unless Settings allows it", async ({ page }) => {
    await page.goto("/analytics", { waitUntil: "networkidle" });
    await expect(page.getByText("Not available for your role")).toBeVisible();
    expect(await page.content()).not.toMatch(/Total delivery cost|Net realisation/);
    expect((await page.request.get("/api/exports/analytics?view=orders&format=csv")).status()).toBe(403);
    expect((await page.request.get("/api/exports/report?type=analytics_monthly&format=csv")).status()).toBe(403);
    await page.goto("/analytics/import");
    await expect(page).toHaveURL(/\/dashboard/);
  });
});
