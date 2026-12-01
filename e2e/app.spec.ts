import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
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

  test("settings save", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Save tracking settings" }).click();
    await expect(page.getByText("Tracking settings saved.")).toBeVisible();
  });

  test("every main page fits a phone screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/dashboard", "/shipments", "/shipments/new", "/track", "/exceptions", "/trace", "/cod-remittance", "/cod-remittance/upload", "/cod-returns", "/couriers", "/reports", "/notifications", "/settings", "/users", "/audit"]) {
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
});
