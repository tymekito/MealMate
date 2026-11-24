// Risk: signed-in-reaches-protected — a signed-in member (saved session) opens protected pages and is not
// bounced to /auth/signin by the middleware. Chosen at /10x-e2e-setup: test-plan.md lists no browser-level risk.
// Seed test: the pattern every generated E2E test copies (role locators, own setup → action → assertion →
// cleanup, wait for state, named after its risk).
import { test, expect } from "@playwright/test";

test("signed-in user reaches protected pages without being sent to sign-in", async ({ page }) => {
  // Setup: the session comes from the `setup` project (storageState). This test creates no data, so there is
  // nothing to clean up — and never "clean up" by signing out: that revokes the session every spec shares.

  await page.goto("/recipes");
  await expect(page).toHaveURL("/recipes");
  await expect(page.getByRole("heading", { name: "Przepisy", level: 1 })).toBeVisible();

  // /plan redirects to today's day plan; its h1 carries the date, so assert the date-free section heading.
  await page.goto("/plan");
  await expect(page).toHaveURL(/\/plan\/\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByRole("heading", { name: "Suma dnia", level: 2 })).toBeVisible();
});
