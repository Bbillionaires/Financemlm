import { expect, test } from "@playwright/test";
const as = (who: string) => ({ storageState: `.data/e2e-auth/${who}.json` });
const uuid = "00000000-0000-4000-8000-000000000000";

test("signed-out visitors reach no portal, file or export", async ({ page, request }) => {
  for (const p of ["/client", "/member", "/admin", "/admin/payouts", "/account"]) { await page.goto(p); await expect(page, p).toHaveURL(/\/login/); }
  for (const p of [`/api/documents/${uuid}`, `/api/submissions/${uuid}`, "/api/exports/report?kind=pipeline", "/api/exports/statement", "/api/exports/my-data"]) expect((await request.get(p, { maxRedirects: 0 })).status(), p).toBeGreaterThanOrEqual(400);
  for (const p of ["/api/storage/forged", `/api/storage/${"a".repeat(200)}`]) expect((await request.get(p)).status(), p).toBeGreaterThanOrEqual(400);
});
test("forged webhooks and direct sign-up calls are refused", async ({ request }) => {
  for (const p of ["/api/webhooks/square", "/api/webhooks/paypal", "/api/webhooks/ses", "/api/webhooks/partners/SANDBOX", "/api/webhooks/partners/DAC"]) expect((await request.post(p, { data: { type: "payment.updated" } })).status(), p).toBeGreaterThanOrEqual(400);
  for (const p of ["/api/auth/sign-up/email", "/api/auth/sign-in/email", "/api/auth/get-session"]) expect([404, 405], p).toContain((await request.post(p, { data: {} })).status());
});
test("security headers are set and no secret or .env file is served", async ({ request }) => {
  const r = await request.get("/"), h = r.headers();
  expect(h["content-security-policy"]).toMatch(/script-src [^;]*'nonce-/);
  expect(h["content-security-policy"]).not.toMatch(/script-src [^;]*'unsafe-(inline|eval)'/);
  expect(h).toMatchObject({ "x-frame-options": "DENY", "x-content-type-options": "nosniff" });
  expect(h["x-powered-by"]).toBeUndefined();
  for (const p of ["/.env", "/package.json", "/server.js", "/..%2f.env"]) expect((await request.get(p)).status(), p).toBeGreaterThanOrEqual(400);
});
test("sign-in never redirects to another site", async ({ page }) => {
  for (const next of ["https://evil.example", "//evil.example", "/\\evil.example"]) {
    await page.context().clearCookies();
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await page.getByLabel("Email").fill("client@demo.test");
    await page.getByLabel("Password").fill("Demo-Password-2026!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/^http:\/\/localhost:3100\/client$/);
  }
});
for (const [who, denied] of Object.entries({
  client: ["/admin", "/member"], pro: ["/admin", "/admin/members"],
  support: ["/admin/payouts", "/admin/audit", "/admin/settings", "/admin/compliance", "/admin/reconcile"],
  finance: ["/admin/clients", "/admin/settings", "/admin/partners", "/admin/content"],
  intake: ["/admin/commissions", "/admin/settings", "/admin/billing", "/admin/audit"],
})) test.describe(who, () => {
  test.use(as(who));
  test(`${who} cannot open other roles' pages`, async ({ page }) => {
    for (const p of denied) { const r = await page.goto(p); expect(r!.status() === 404 || !page.url().endsWith(p), `${who} opened ${p}`).toBe(true); }
  });
});
test.describe("exports", () => {
  test.use(as("admin"));
  test("personal data needs the same site and a reason", async ({ request }) => {
    const form = { kind: "applications", format: "csv", reason: "Regulator request 42" };
    expect((await request.post("/api/exports/report", { form, headers: { origin: "https://evil.example" } })).status()).toBe(403);
    expect((await request.post("/api/exports/report", { form: { ...form, reason: "" }, headers: { origin: "http://localhost:3100" } })).status()).toBe(400);
    expect((await request.post("/api/exports/report", { form, headers: { origin: "http://localhost:3100" } })).status()).toBe(200);
  });
});

test("members see their own rate, and the combined plan calculates it", async ({ browser }) => {
  const member = await (await browser.newContext({ storageState: ".data/e2e-auth/agency.json" })).newPage();
  await member.goto("/member/commissions");
  await expect(member.getByRole("heading", { name: "Your rate" }).locator("xpath=ancestor::section[1]")).toContainText("50%");
  const staff = await (await browser.newContext({ storageState: ".data/e2e-auth/finance.json" })).newPage();
  await staff.goto("/admin/compensation");
  await staff.getByLabel("Plan version").selectOption({ label: "Combined plan v1" });
  await staff.locator('select[name=product]').selectOption({ index: 1 });
  await staff.getByLabel("Funded amount").fill("100000");
  await staff.getByLabel("Fee collected").fill("10000");
  await staff.getByLabel("Direct member's tier").selectOption("FREE");
  await staff.getByRole("button", { name: "Calculate" }).click();
  await expect(staff.getByRole("row").filter({ hasText: "Direct member" })).toContainText("$1,000.00");
  if (process.env.SHOTS) {
    await staff.locator("summary", { hasText: "Combined plan v1" }).click();
    await staff.screenshot({ path: `${process.env.SHOTS}/plan.png`, fullPage: true });
    await member.screenshot({ path: `${process.env.SHOTS}/rate.png` });
  }
});

test("the membership page and member agreement state the rates in use", async ({ page }) => {
  await page.goto("/membership");
  await expect(page.getByRole("row").filter({ hasText: "Starting rate, free" })).toContainText("10%");
  await expect(page.getByRole("row").filter({ hasText: "$250,000 or more" })).toContainText("35%");
  await expect(page.getByRole("row").filter({ hasText: "$1,000,000 or more" })).toContainText("50%");
  const professional = page.getByRole("row").filter({ hasText: "Professional" }).filter({ hasText: "0.75%" });
  await expect(professional).toContainText("35%");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/membership.png`, fullPage: true });
  await page.getByRole("link", { name: "Read the full member agreement" }).click();
  await expect(page.locator("main")).toContainText("free members start at 10%");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/agreement.png`, fullPage: true });
});
