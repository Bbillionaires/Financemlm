import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
const PASSWORD = "Demo-Password-2026!";
const signIn = async (page: Page, email: string, password: string) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
};
/** The standard authenticator-app calculation (RFC 6238). */
const totp = (secret: string) => {
  const bits = [...secret.replace(/=+$/, "").toUpperCase()].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))), step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", key).update(step).digest(), at = h[19]! & 15;
  return String((h.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, "0");
};

test("two-step sign-in: set up, then needed at the next sign-in", async ({ page }) => {
  await signIn(page, "basic@demo.test", PASSWORD);
  await expect(page).toHaveURL(/\/member$/);
  await page.goto("/account/security");
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  const secret = (await page.locator("code").first().textContent())!;
  await page.getByLabel("Six-digit code from the app").fill("000000");
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.locator("p[role=alert]")).toBeVisible();
  await page.getByLabel("Six-digit code from the app").fill(totp(secret));
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(page.getByText("Two-step sign-in is on.").first()).toBeVisible();
  await page.context().clearCookies();
  await signIn(page, "basic@demo.test", PASSWORD);
  await expect(page).toHaveURL(/\/two-factor/);
  await page.goto("/member");
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, "basic@demo.test", PASSWORD);
  await page.getByLabel("Code").fill(totp(secret));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/member$/);
});

test("password reset ends other sessions and never says whether an account exists", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await signIn(other, "compliance@demo.test", PASSWORD);
  await expect(other).toHaveURL(/\/admin$/);
  const said: string[] = [];
  for (const email of ["nobody@demo.test", "compliance@demo.test"]) {
    await page.goto("/forgot-password");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send link" }).click();
    await expect(page.getByRole("status")).not.toBeEmpty();
    said.push((await page.getByRole("status").textContent())!);
  }
  expect(said[0]).toBe(said[1]);
  await expect(async () => { await page.goto("/dev/mailbox?to=compliance@demo.test"); await page.locator("article a").first().click({ timeout: 1000 }); }).toPass();
  await page.getByLabel("New password").fill("A-Brand-New-Password-1");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page).toHaveURL(/\/login/);
  await other.goto("/admin");
  await expect(other).toHaveURL(/\/login/);
  await signIn(page, "compliance@demo.test", "A-Brand-New-Password-1");
  await expect(page).toHaveURL(/\/admin$/);
});

test.describe("software plan", () => {
  test.use({ storageState: ".data/e2e-auth/free.json" });
  test("a plan starts only after the payment is confirmed, and can be canceled by the member", async ({ page }) => {
    page.on("dialog", (d) => d.accept());
    await page.goto("/member/materials");
    await page.goto("/member/billing");
    await expect(page.getByText("Free participant. There is nothing to pay.")).toBeVisible();
    await page.locator("summary", { hasText: "Basic" }).click();
    const plan = page.locator("details[open]");
    await plan.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(page).toHaveURL(/billing/);
    await plan.getByRole("checkbox").check();
    await plan.getByRole("button", { name: "Continue to checkout" }).click();
    await expect(page).toHaveURL(/demo-checkout/);
    const checkout = page.url();
    await page.goto("/member/billing?checkout=returned");
    await expect(page.getByText("Free participant. There is nothing to pay.")).toBeVisible();
    await page.goto(checkout);
    await page.getByRole("button", { name: "Approve demo payment" }).click();
    await expect(page).toHaveURL(/member\/billing/);
    await expect(page.getByText(/\$29.99 a month/).first()).toBeVisible();
    await page.getByRole("button", { name: "Cancel plan" }).click();
    await expect(page.getByText(/will not renew/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel plan" })).toHaveCount(0);
  });

  test("a member can end their membership and sees when a small balance is paid", async ({ page }) => {
    page.on("dialog", (d) => d.accept());
    expect((await page.goto("/m/dana-lee"))!.status()).toBe(200);
    await page.goto("/member/settings");
    await expect(page.getByText("between 90 and 180 days after you leave")).toBeVisible();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/leave.png`, fullPage: true });
    await page.getByLabel("I want to end my membership").check();
    await page.getByRole("button", { name: "End my membership" }).click();
    await expect(page).toHaveURL(/\/member$/);
    await expect(page.getByText(/Your membership ended on/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Share your page" })).toHaveCount(0);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/left.png` });
    await page.goto("/member/commissions");
    await expect(page.getByText(/A balance under \$200 is paid between/)).toBeVisible();
    expect((await page.goto("/m/dana-lee"))!.status()).toBe(404);
  });
});
