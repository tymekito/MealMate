// risk: test-plan.md #2 — facet: the day plan's sum says it is incomplete and names the meal and the ingredient not counted
//   (the day's completeness and partial sums: src/lib/services/meal-plan.test.ts; the recipe page and library
//   signal: tests/e2e/recipe-incomplete-macros-signal.spec.ts)
// seed: tests/e2e/seed.spec.ts
import { test, expect } from "@playwright/test";
import { appOrigin } from "./support/origin";
import { uniquePlanDate } from "./support/plan-date";

test.describe("risk #2 — the day plan signals incomplete macros", () => {
  let date = "";
  let recipeName = "";
  let recipeId: string | undefined;
  let mealAdded = false;

  test.afterEach(async ({ page, baseURL }) => {
    // Cleanup — asserted, in reverse order of creation: the plan meal first, then the recipe.
    if (mealAdded) {
      // The meal route returns no id: remove it on the day page (the date is this test's own).
      const remove = page.getByRole("button", { name: `Usuń ${recipeName} z planu`, exact: true });
      await page.goto(`/plan/${date}`);
      await remove.click();
      await page.waitForURL((url) => url.pathname === `/plan/${date}` && url.searchParams.get("removed") === "1");
      await expect(remove).toBeHidden();
      mealAdded = false;
    }
    if (recipeId !== undefined) {
      const res = await page.request.delete(`/api/recipes/${recipeId}`, { headers: { Origin: appOrigin(baseURL) } });
      await expect(res).toBeOK();
      recipeId = undefined;
    }
  });

  test("a day with a meal whose recipe lacks nutrition data is summed as incomplete, naming the meal and ingredient", async ({
    page,
    baseURL,
  }) => {
    // Neutral, unique data: the name must not contain the words the assertions look for ("niepełne"), and the
    // day is this test's own, so the day's sum holds only this meal.
    date = uniquePlanDate();
    recipeName = `E2E posiłek z przyprawą ${Date.now()}`;
    test.info().annotations.push({ type: "test-data", description: `${recipeName} @ ${date}` });
    const origin = appOrigin(baseURL);

    // Arrange through the API: a recipe with one complete seed ingredient and one without nutrition data
    // (exact seed names, so the catalog is reused, not extended)...
    const created = await page.request.post("/api/recipes", {
      headers: { Origin: origin },
      multipart: {
        payload: JSON.stringify({
          name: recipeName,
          servings: 1,
          steps: "",
          ingredients: [
            { newName: "awokado", quantity: 100, unit: "g" },
            { newName: "przyprawa domowa", quantity: 5, unit: "g" },
          ],
        }),
      },
    });
    expect(created.status()).toBe(201);
    const id = ((await created.json()) as { id: string }).id;
    recipeId = id;

    // ...planned as one serving on this test's own date.
    const added = await page.request.post("/api/plan/meals", {
      headers: { Origin: origin },
      form: { date, recipeId: id, servings: "1" },
      maxRedirects: 0,
    });
    // Remember the meal only when the server says it was added, so the cleanup never skips a real entry.
    const location = added.headers().location;
    mealAdded = added.status() === 303 && location === `/plan/${date}?added=1`;
    expect(added.status()).toBe(303);
    expect(location).toBe(`/plan/${date}?added=1`);

    // Open the day: its sum says it is incomplete and names the meal and the ingredient that was not counted.
    await page.goto(`/plan/${date}`);
    await expect(page.getByRole("heading", { name: "Suma dnia", level: 2 })).toBeVisible();
    await expect(page.getByText("Niepełne — nie policzono:")).toBeVisible();
    await expect(
      page.getByText(`${recipeName} — przyprawa domowa: brak wartości odżywczych`, { exact: true }),
    ).toBeVisible();

    // The meal itself carries the same flag in the day's meal list.
    const meal = page
      .getByRole("region", { name: "Posiłki" })
      .getByRole("listitem")
      .filter({ has: page.getByRole("link", { name: recipeName }) });
    await expect(meal).toContainText("niepełne dane");
  });
});
