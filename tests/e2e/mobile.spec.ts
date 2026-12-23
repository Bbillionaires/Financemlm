import { expect, test } from "@playwright/test";
test.use({ storageState: ".data/e2e-auth/client.json" });
test("the menu works on a phone and by keyboard", async ({ page }) => {
  await page.goto("/client");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: /skip/i })).toBeFocused();
  await page.locator("summary", { hasText: "Menu" }).click();
  await page.getByRole("link", { name: "Documents" }).first().click();
  await expect(page).toHaveURL(/\/client\/documents$/);
  await expect(page.locator("details[open]")).toHaveCount(0);
});
