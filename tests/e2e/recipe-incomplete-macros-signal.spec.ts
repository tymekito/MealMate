// risk: test-plan.md #2 — facet: the screen signals incomplete macros and names the ingredient that was not counted
//   (the computation itself — complete: false + the named line — is covered by unit tests and
//   src/lib/services/recipes.integration.test.ts; this spec covers what only the rendered pages show).
// seed: tests/e2e/seed.spec.ts
import { test, expect } from "@playwright/test";
import { waitForIslands } from "./support/hydration";

test.describe("risk #2 — incomplete recipe macros are signalled on screen", () => {
  let recipeId: string | undefined;

  test.afterEach(async ({ page }) => {
    // Cleanup — asserted. The id comes from the save response itself (route below), so no id means the server
    // never created the recipe.
    if (recipeId === undefined) return;
    // Astro's origin check rejects a body-less DELETE without the app's own Origin, as a browser sends it.
    const res = await page.request.delete(`/api/recipes/${recipeId}`, {
      headers: { Origin: new URL(page.url()).origin },
    });
    await expect(res).toBeOK();
    recipeId = undefined;
  });

  test("recipe with an ingredient lacking nutrition data is shown as incomplete, naming that ingredient", async ({
    page,
  }) => {
    // Neutral name: it must not contain the words the assertions look for ("niepełne").
    const recipeName = `E2E przepis z przyprawą ${Date.now()}`;
    test.info().annotations.push({ type: "test-data", description: recipeName });

    // Capture the new recipe's id from the creating call (pass-through, the app sees the real response): the
    // cleanup needs it even if the redirect that follows the save never lands.
    await page.route("**/api/recipes", async (route) => {
      const response = await route.fetch();
      if (route.request().method() === "POST" && response.status() === 201) {
        recipeId = ((await response.json()) as { id: string }).id;
      }
      await route.fulfill({ response });
    });

    // Open the new-recipe form as the signed-in member; wait for the island (the submit creates a record, no retry).
    await page.goto("/recipes/new");
    await waitForIslands(page);

    // Fill a recipe with one complete seed ingredient and one without nutrition data ("przyprawa domowa").
    // Exact seed names: any other text would add a new ingredient to the shared catalog.
    await page.getByLabel("Nazwa przepisu").fill(recipeName);
    await page.getByLabel("Liczba porcji").fill("2");

    const firstRow = page.getByRole("listitem").filter({ has: page.getByRole("combobox", { name: "Składnik 1" }) });
    await firstRow.getByRole("combobox", { name: "Składnik 1" }).fill("awokado");
    await firstRow.getByLabel("Ilość").fill("100");
    await firstRow.getByLabel("Jednostka").selectOption("g");

    await page.getByRole("button", { name: "Dodaj składnik" }).click();
    const secondRow = page.getByRole("listitem").filter({ has: page.getByRole("combobox", { name: "Składnik 2" }) });
    await secondRow.getByRole("combobox", { name: "Składnik 2" }).fill("przyprawa domowa");
    await secondRow.getByLabel("Ilość").fill("5");
    await secondRow.getByLabel("Jednostka").selectOption("g");

    // Save; the form leaves for the saved recipe's page.
    await page.getByRole("button", { name: "Dodaj przepis" }).click();
    await page.waitForURL((url) => recipeId !== undefined && url.pathname === `/recipes/${recipeId}`);

    // The recipe page says the macros are incomplete and names the ingredient that was not counted.
    await expect(page.getByRole("heading", { name: recipeName, level: 1 })).toBeVisible();
    await expect(page.getByText("Niepełne — nie policzono:")).toBeVisible();
    await expect(page.getByText("przyprawa domowa — brak wartości odżywczych", { exact: true })).toBeVisible();

    // The recipe library flags the same recipe as incomplete next to its kcal per serving.
    await page.goto("/recipes");
    await expect(page.getByRole("link", { name: recipeName })).toContainText("niepełne dane");
  });
});
