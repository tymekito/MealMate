// risk: test-plan.md #2 — facet: a member fills in the nutrition values of an ingredient (in the recipe form, then
//   on the recipe page) and the recipe shows complete macros that match the hand calculation
//   (the conversion, the limits, the atomic save and the PATCH route are covered by unit tests and
//   src/test/api/ingredient-nutrition.integration.test.ts; this spec covers what only the rendered pages show).
// seed: tests/e2e/seed.spec.ts
// The catalog rows these tests add stay in the (local) database: they get unique names so reruns never collide.
import { test, expect, type Page } from "@playwright/test";
import { waitForIslands } from "./support/hydration";
import { appOrigin } from "./support/origin";

// A recipe of one serving with 50 g of one ingredient: the macros of the recipe and of the serving are the
// same, and 50 g is half of the values per 100 g.
async function expectMacros(page: Page, expected: { kcal: string; protein: string; fat: string; carbs: string }) {
  const table = page.getByRole("table");
  const rows = [
    ["Kalorie", `${expected.kcal} kcal`],
    ["Białko", `${expected.protein} g`],
    ["Tłuszcze", `${expected.fat} g`],
    ["Węglowodany", `${expected.carbs} g`],
  ] as const;
  for (const [label, text] of rows) {
    // "Cały przepis" and "1 porcja" columns: one serving, so both show the same value.
    await expect(table.getByRole("row", { name: new RegExp(`^${label}`) }).getByRole("cell")).toHaveText([text, text]);
  }
}

test.describe("risk #2 — nutrition values filled in by a member give complete recipe macros", () => {
  let recipeId: string | undefined;

  test.afterEach(async ({ page, baseURL }) => {
    // Cleanup — asserted. The id comes from the creating call itself, so no id means the server never created
    // the recipe. Astro's origin check rejects a body-less DELETE without the app's own Origin.
    if (recipeId === undefined) return;
    const res = await page.request.delete(`/api/recipes/${recipeId}`, { headers: { Origin: appOrigin(baseURL) } });
    await expect(res).toBeOK();
    recipeId = undefined;
  });

  test("a new ingredient filled in per 1 kg in the form gives complete macros on the recipe page", async ({ page }) => {
    const recipeName = `E2E przepis z groszkiem ${Date.now()}`;
    // A name no catalog row has, so the row is a new (yellow) ingredient every run.
    const ingredientName = `groszek-e2e-a-${Date.now()}`;
    test.info().annotations.push({ type: "test-data", description: `${recipeName} / ${ingredientName}` });

    // Capture the new recipe's id from the creating call (pass-through): the cleanup needs it even if the
    // redirect that follows the save never lands.
    await page.route("**/api/recipes", async (route) => {
      const response = await route.fetch();
      if (route.request().method() === "POST" && response.status() === 201) {
        recipeId = ((await response.json()) as { id: string }).id;
      }
      await route.fulfill({ response });
    });

    // Wait for the island: the submit creates records, so it must not run before hydration (no retry).
    await page.goto("/recipes/new");
    await waitForIslands(page);

    await page.getByLabel("Nazwa przepisu").fill(recipeName);
    await page.getByLabel("Liczba porcji").fill("1");

    const row = page.getByRole("listitem").filter({ has: page.getByRole("combobox", { name: "Składnik 1" }) });
    await row.getByRole("combobox", { name: "Składnik 1" }).fill(ingredientName);
    await row.getByLabel("Ilość").fill("50");
    await row.getByLabel("Jednostka").selectOption("g");

    // The new ingredient is flagged as lacking values; the button opens the fields.
    await expect(row.getByText("nowy składnik — brak wartości odżywczych")).toBeVisible();
    const toggle = row.getByRole("button", { name: "Uzupełnij wartości" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    // Typed per 1 kg: 2000 kcal, 100 g protein, 50 g fat, 300 g carbs...
    await row.getByLabel("Kalorie na 1 kg", { exact: true }).fill("2000");
    await row.getByLabel("Białko na 1 kg", { exact: true }).fill("100");
    await row.getByLabel("Tłuszcz na 1 kg", { exact: true }).fill("50");
    await row.getByLabel("Węglowodany na 1 kg", { exact: true }).fill("300");

    // ...which the linked per-100 g fields show divided by 10: 200 / 10 / 5 / 30.
    await expect(row.getByLabel("Kalorie na 100 g", { exact: true })).toHaveValue("200");
    await expect(row.getByLabel("Białko na 100 g", { exact: true })).toHaveValue("10");
    await expect(row.getByLabel("Tłuszcz na 100 g", { exact: true })).toHaveValue("5");
    await expect(row.getByLabel("Węglowodany na 100 g", { exact: true })).toHaveValue("30");

    // Save; the form leaves for the saved recipe's page.
    await page.getByRole("button", { name: "Dodaj przepis" }).click();
    await page.waitForURL((url) => recipeId !== undefined && url.pathname === `/recipes/${recipeId}`);
    await expect(page.getByRole("heading", { name: recipeName, level: 1 })).toBeVisible();

    // Hand calculation: 50 g of an ingredient with 200 kcal / 10 g protein / 5 g fat / 30 g carbs per 100 g is
    // half of it: 100 kcal, 5 g protein, 2.5 g fat, 15 g carbs. formatMacros (pl-PL): kcal whole, grams with
    // one decimal and a comma, so "100 kcal", "5,0 g", "2,5 g", "15,0 g". One serving: recipe = serving.
    await expectMacros(page, { kcal: "100", protein: "5,0", fat: "2,5", carbs: "15,0" });
    // Complete: nothing is left out of the sum.
    await expect(page.getByText("Niepełne — nie policzono:")).toBeHidden();
  });

  test("correcting an ingredient's value on the recipe page recomputes the macros", async ({ page, baseURL }) => {
    const recipeName = `E2E przepis do poprawki ${Date.now()}`;
    const ingredientName = `groszek-e2e-b-${Date.now()}`;
    test.info().annotations.push({ type: "test-data", description: `${recipeName} / ${ingredientName}` });

    // Arrange through the API (own data, independent of the form scenario): one serving, 50 g of a new
    // ingredient saved with 200 kcal / 10 g protein / 5 g fat / 30 g carbs per 100 g.
    const created = await page.request.post("/api/recipes", {
      headers: { Origin: appOrigin(baseURL) },
      multipart: {
        payload: JSON.stringify({
          name: recipeName,
          servings: 1,
          steps: "",
          ingredients: [
            {
              newName: ingredientName,
              quantity: 50,
              unit: "g",
              nutrition: { kcal: 200, protein: 10, fat: 5, carbs: 30 },
            },
          ],
        }),
      },
    });
    expect(created.status()).toBe(201);
    recipeId = ((await created.json()) as { id: string }).id;

    // Before the change: 50 g is half of the values per 100 g (100 kcal, 5,0 / 2,5 / 15,0 g).
    await page.goto(`/recipes/${recipeId}`);
    await waitForIslands(page);
    await expect(page.getByRole("heading", { name: recipeName, level: 1 })).toBeVisible();
    await expectMacros(page, { kcal: "100", protein: "5,0", fat: "2,5", carbs: "15,0" });

    // The ingredient has values, so its editor says "Edytuj" (not "Uzupełnij") and starts with the stored values.
    const editor = page.getByRole("group", { name: `Wartości odżywcze: ${ingredientName}` });
    const toggle = editor.getByRole("button", { name: "Edytuj" });
    await toggle.click();
    const kcal = editor.getByLabel("Kalorie na 100 g", { exact: true });
    await expect(kcal).toHaveValue("200");

    // Change kcal to 300 per 100 g and save; the successful save reloads the page.
    await kcal.fill("300");
    const saved = page.waitForResponse(
      (response) => response.url().includes("/nutrition") && response.request().method() === "PATCH",
    );
    await editor.getByRole("button", { name: "Zapisz wartości" }).click();
    expect((await saved).status()).toBe(200);

    // Hand calculation: 50 g of 300 kcal per 100 g is 150 kcal; protein, fat and carbs are unchanged.
    // The old page shows 100 kcal, so this passes only once the reloaded page has the recomputed macros.
    await expectMacros(page, { kcal: "150", protein: "5,0", fat: "2,5", carbs: "15,0" });

    // The new value is what the editor shows after the reload.
    await waitForIslands(page);
    await editor.getByRole("button", { name: "Edytuj" }).click();
    await expect(editor.getByLabel("Kalorie na 100 g", { exact: true })).toHaveValue("300");
  });
});
