import { test as setup, expect } from "@playwright/test";

const authFile = "playwright/.auth/user.json";

setup("sign in once and save the session", async ({ page }) => {
  const username = process.env.E2E_USERNAME;
  const password = process.env.E2E_PASSWORD;
  if (!username || !password) {
    throw new Error("Set E2E_USERNAME and E2E_PASSWORD (see context/foundation/test-stack.md, ## E2E)");
  }

  await page.goto("/auth/signin");
  // The form is a React island (client:load): input typed before it hydrates is dropped and its validation
  // then blocks the submit. Retry fill + submit until the submit leaves the sign-in page. Clear before
  // filling: re-filling the same value fires no change event in a controlled input.
  await expect(async () => {
    await page.getByLabel("Email").fill("");
    await page.getByLabel("Email").fill(username);
    // exact: the "Show password" toggle button would also match a substring "Password".
    await page.getByLabel("Password", { exact: true }).fill("");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/signin"), { timeout: 5_000 });
  }).toPass();
  // Only a signed-in user reaches the dashboard.
  await expect(page.getByRole("heading", { name: "Twój dzień" })).toBeVisible();

  await page.context().storageState({ path: authFile });
});
