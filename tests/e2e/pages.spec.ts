import { expect, test, type Page } from "@playwright/test";
const as = (who: string) => `.data/e2e-auth/${who}.json`;
/** Loads each page and fails on an error page, a script error, a blocked resource, a missing heading or sideways scrolling. */
async function visit(page: Page, paths: string[]) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`${page.url()}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${page.url()}: ${m.text()}`); });
  for (const p of paths) {
    const r = await page.goto(p, { waitUntil: "load" });
    if (r?.status() !== 200) problems.push(`${p}: status ${r?.status()}`);
    if ((await page.locator("h1").count()) !== 1) problems.push(`${p}: ${await page.locator("h1").count()} main headings`);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (wide > 0) problems.push(`${p}: ${wide}px wider than the screen`);
    const unnamed = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("input:not([type=hidden]),select,textarea,button,a[href]")].filter((e) => !(e.getAttribute("aria-label") || e.textContent?.trim() || (e as HTMLInputElement).labels?.length)).map((e) => e.outerHTML.slice(0, 120)));
    if (unnamed.length) problems.push(`${p}: controls without a name: ${unnamed.join(" ")}`);
  }
  expect(problems).toEqual([]);
}
const PUBLIC = ["/", "/products", "/products/MCA", "/membership", "/apply", "/apply?product=MCA", "/legal/terms", "/legal/privacy", "/legal/member-agreement", "/login", "/register", "/join", "/forgot-password", "/reset-password", "/check-email", "/two-factor", "/m/priya-shah", "/m/alex-rivera"];
const SHARED = ["/notifications", "/support", "/account", "/account/security"];
const PAGES: Record<string, string[]> = {
  client: ["/client", "/client/applications", "/client/documents", "/client/profile", "/apply?product=EQUIPMENT", ...SHARED],
  pro: ["/member", "/member/referrals", "/member/commissions", "/member/team", "/member/materials", "/member/training", "/member/billing", "/member/settings", ...SHARED],
  admin: ["", "/applications", "/audit", "/billing", "/clients", "/clients/requests", "/commissions", "/compensation", "/compliance", "/content", "/integrations", "/members", "/partners", "/payouts", "/products", "/queue", "/reconcile", "/reports", "/settings", "/submissions", "/support"].map((p) => `/admin${p}`),
};
test("public pages", ({ page }) => visit(page, PUBLIC));
for (const [who, paths] of Object.entries(PAGES)) test.describe(who, () => { test.use({ storageState: as(who) }); test(`${who} pages`, ({ page }) => visit(page, paths)); });
test.describe("small screen", () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test("public pages fit", ({ page }) => visit(page, PUBLIC));
  for (const [who, paths] of Object.entries(PAGES)) test.describe(who, () => { test.use({ storageState: as(who) }); test(`${who} pages fit`, ({ page }) => visit(page, paths)); });
});
