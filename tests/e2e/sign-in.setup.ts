import { expect, test } from "@playwright/test";
for (const who of ["admin", "finance", "intake", "compliance", "support", "agency", "pro", "basic", "free", "client"]) {
  test(`sign in as ${who}`, async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(`${who}@demo.test`);
    await page.getByLabel("Password").fill("Demo-Password-2026!");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/(admin|member|client)$/);
    await page.context().storageState({ path: `.data/e2e-auth/${who}.json` });
  });
}
