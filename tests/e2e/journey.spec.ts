import { expect, test, type Browser, type Page } from "@playwright/test";
import { pdf } from "../files";

// One application from a member's link to a paid commission, through the screens only. Every record is synthetic.
test.describe.configure({ mode: "serial" });
const id = Date.now().toString(36), email = `journey-${id}@demo.test`, ref = `F-${id}`;
let application = "", submission = "";
const open = async (browser: Browser, who: string) => (await browser.newContext({ storageState: `.data/e2e-auth/${who}.json` })).newPage();
const done = (page: Page, text: string | RegExp) => expect(page.getByRole("status").filter({ hasText: text })).toBeVisible();
const lineOf = (page: Page, text: string) => page.getByRole("row").filter({ hasText: text });

test("a visitor follows a member's link, confirms their email and applies", async ({ browser }) => {
  const context = await browser.newContext(), page = await context.newPage();
  await page.goto("/m/priya-shah");
  await page.goto("/register");
  await expect(page.getByText("Referred by Priya Shah")).toBeVisible();
  await page.getByLabel("First name").fill("Robin");
  await page.getByLabel("Last name").fill("Journeyman");
  await page.getByLabel("State").selectOption("FL");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("short");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.locator("p[role=alert]")).toBeVisible();
  await expect(page.getByLabel("First name")).toHaveValue("Robin");
  await page.getByLabel("Password").fill("Journey-Password-2026");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/check-email/);
  const mail = await context.newPage();
  await expect(async () => { await mail.goto(`/dev/mailbox?to=${email}`); await mail.locator("article a").first().click({ timeout: 1000 }); }).toPass();
  await expect(mail).toHaveURL(/\/client$/);

  await mail.goto("/apply?product=EQUIPMENT");
  await mail.getByLabel("Amount you need").fill("100,000");
  await mail.getByLabel("Legal business name").fill("Journey Bakery LLC");
  await mail.getByLabel("Business type").selectOption("LLC");
  await mail.getByRole("button", { name: "Continue" }).click();
  await expect(mail).toHaveURL(/\/client\/applications\/[\w-]{36}/);
  application = new URL(mail.url()).pathname.split("/").at(-1)!;
  await mail.getByLabel("Equipment and vendor").fill("Oven from Example Supply");
  await mail.getByLabel("Condition").selectOption("New");
  await mail.getByLabel("Average monthly revenue").fill("40000");
  await mail.getByRole("button", { name: "Submit application" }).click();
  await expect(mail.locator("p[role=alert]")).toBeVisible();
  await mail.getByLabel("Months in business").fill("36");
  await mail.getByRole("checkbox").check();
  await mail.getByRole("button", { name: "Submit application" }).click();
  await expect(mail.getByText("Application submitted")).toBeVisible();

  const files = mail.locator("input[type=file]");
  await files.nth(0).setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: pdf(`${id}-invoice`) });
  await expect(mail.getByText("Uploaded", { exact: true })).toHaveCount(1);
  await files.nth(1).setInputFiles([1, 2, 3].map((n) => ({ name: `statement-${n}.pdf`, mimeType: "application/pdf", buffer: pdf(`${id}-${n}`) })));
  await expect(mail.getByText("Uploaded", { exact: true })).toHaveCount(4);
  await expect(async () => { await mail.reload(); await expect(mail.getByText("Complete, 3 files")).toBeVisible({ timeout: 1000 }); await expect(mail.getByText("Complete, 1 file", { exact: true })).toBeVisible({ timeout: 1000 }); }).toPass();
  await context.storageState({ path: ".data/e2e-auth/journey.json" });
});

test("the referring member sees progress only, and others see nothing", async ({ browser }) => {
  const pro = await open(browser, "pro");
  await pro.goto("/member/referrals");
  await lineOf(pro, "Robin J.").getByRole("link").click();
  await expect(pro).toHaveURL(/\/member\/referrals\/[\w-]{36}$/);
  await expect(pro.locator("main")).toContainText("Robin J.");
  for (const hidden of ["Journeyman", email, "Bakery", "statement-1"]) await expect(pro.locator("main")).not.toContainText(hidden);
  const url = pro.url();
  const other = await open(browser, "agency");
  expect((await other.goto(url))!.status()).toBe(404);
  const stranger = await open(browser, "client");
  expect((await stranger.goto(`/client/applications/${application}`))!.status()).toBe(404);
});

test("intake reviews, the customer agrees, and the submission is recorded by hand", async ({ browser }) => {
  const staff = await open(browser, "intake");
  await staff.goto(`/admin/applications/${application}`);
  for (const status of ["IN_REVIEW", "READY"]) {
    await staff.getByLabel("New status").selectOption(status);
    await staff.getByRole("button", { name: "Update status" }).click();
    await expect(staff.getByRole("option", { name: status === "READY" ? "Ready" : "In review", exact: true })).toHaveCount(0);
  }
  await staff.getByRole("listitem").filter({ hasText: "David Allen Capital" }).getByRole("button", { name: "Ask the customer" }).click();
  await expect(staff.getByText("Waiting for customer")).toBeVisible();

  const customer = await open(browser, "journey");
  await customer.goto(`/client/applications/${application}`);
  await expect(customer.getByRole("heading", { name: /share this file with David Allen Capital/ })).toBeVisible();
  await customer.getByRole("button", { name: "Yes, share it" }).click();
  await expect(customer.getByRole("heading", { name: "Partners you agreed to" })).toBeVisible();

  await staff.reload();
  await staff.getByRole("button", { name: "Prepare package" }).click();
  await expect(async () => { await staff.goto(`/admin/applications/${application}`); await staff.getByRole("link", { name: /^SUB-/ }).click({ timeout: 1000 }); await expect(staff).toHaveURL(/submissions\//, { timeout: 3000 }); }).toPass();
  submission = new URL(staff.url()).pathname;
  const pack = await staff.request.get(`/api/submissions/${submission.split("/").at(-1)}`);
  expect(pack.status()).toBe(200);
  await staff.getByLabel("Partner's reference").fill(`DAC-${id}`);
  await staff.getByRole("button", { name: "Record submission" }).click();
  await expect(staff.getByText(`DAC-${id}`)).toBeVisible();
  await staff.getByLabel("New status").selectOption("APPROVED");
  await staff.getByRole("button", { name: "Update status" }).click();
  await staff.getByLabel("Funding reference").fill(ref);
  await staff.getByLabel("Funded on").fill("2026-12-01");
  await staff.getByLabel("Funded amount").fill("100000");
  await staff.getByLabel("Expected fee").fill("10000");
  await staff.getByRole("button", { name: "Record funding" }).click();
  await expect(lineOf(staff, ref)).toContainText("$100,000.00");
});

test("finance imports, clears and approves; two people sign the payout", async ({ browser }) => {
  const finance = await open(browser, "finance");
  await finance.goto("/admin/reconcile");
  if (!(await finance.getByLabel("Statement reference").isVisible())) await finance.getByText("Import a statement").click();
  await finance.getByLabel("Partner", { exact: true }).first().selectOption({ label: "David Allen Capital" });
  await finance.getByLabel("Statement reference").fill(`ST-${id}`);
  await finance.getByLabel("File (CSV or Excel)").setInputFiles({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from(`line_ref,funding_ref,type,amount,received_on\nR-${id},${ref},receipt,10000.00,2026-12-05\n`) });
  await finance.getByRole("button", { name: "Check the file" }).click();
  await expect(finance.getByRole("heading", { name: `Statement ST-${id}` })).toBeVisible();
  await finance.getByRole("button", { name: "Record 1 line" }).click();
  await done(finance, /record/i);
  await finance.goto("/admin/reconcile");
  finance.on("dialog", (d) => d.accept());
  await lineOf(finance, ref).getByRole("button", { name: "Money is in the bank" }).click();
  await expect(lineOf(finance, ref)).toContainText("Cleared");

  await finance.goto("/admin/commissions");
  await expect(lineOf(finance, ref).first()).toBeVisible();
  const boxes = finance.locator("input[name=ids]");
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await box.check();
  await finance.getByRole("button", { name: "Approve selected" }).click();
  await expect(boxes).toHaveCount(0);

  for (const who of ["pro", "agency"]) {
    const m = await open(browser, who);
    await m.goto("/member/commissions");
    await m.getByLabel("Legal name for tax reporting").fill(`${who} legal name`);
    await m.getByRole("button", { name: "Save" }).click();
    await done(m, "Saved");
  }
  await finance.goto("/admin/payouts");
  for (const name of ["Priya Shah", "Alex Rivera"]) {
    const box = finance.locator("details", { hasText: `${name} (` }).last();
    await box.locator("summary").first().click();
    await box.getByLabel("Tax form").selectOption("VERIFIED");
    await box.getByLabel("Bank payee reference").fill(`PAYEE-${id}`);
    await box.getByRole("button", { name: "Save" }).click();
    await expect(finance.locator("summary", { hasText: `${name} (` })).toHaveCount(0);
  }
  await finance.getByRole("button", { name: "Create batch" }).click();
  await expect(finance.getByText("0 of 2")).toBeVisible();
  await expect(finance.getByRole("button", { name: "Record as paid" })).toHaveCount(0);

  // The file cannot be downloaded until two different people have approved.
  await finance.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(finance.getByText("1 of 2")).toBeVisible();
  await expect(finance.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await expect(finance.getByRole("button", { name: "Download payment file" })).toHaveCount(0);
  const admin = await open(browser, "admin");
  admin.on("dialog", (d) => d.accept());
  await admin.goto("/admin/payouts");
  await admin.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(admin.getByText("2 of 2")).toBeVisible();
  await finance.reload();
  const [file] = await Promise.all([finance.waitForEvent("download"), finance.getByRole("button", { name: "Download payment file" }).click()]);
  expect(file.suggestedFilename()).toContain(".csv");
  await finance.reload();
  await finance.getByLabel("Bank confirmation number").fill(`BANK-${id}`);
  await finance.getByRole("button", { name: "Record as paid" }).click();
  await expect(finance.getByText(`Bank confirmation BANK-${id}`)).toBeVisible();

  const pro = await open(browser, "pro");
  await pro.goto("/member/commissions");
  await expect(pro.locator("tbody tr").first()).toContainText("Paid");
  await expect(pro.locator("main")).not.toContainText("David Allen");
});
