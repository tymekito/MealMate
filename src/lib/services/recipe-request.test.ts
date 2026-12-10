import { describe, expect, it } from "vitest";
import { parseRecipeForm, readRecipeForm } from "@/lib/services/recipe-request";
import { PHOTO_MAX_BYTES } from "@/lib/services/recipes";

const OATS_ID = "3f2b6c1e-8d4a-4f5b-9c2e-1a2b3c4d5e6f";

const validPayload = {
  name: "Owsianka",
  servings: 2,
  steps: "Zagotuj mleko.",
  ingredients: [{ ingredientId: OATS_ID, quantity: 80, unit: "g" }],
};

function formWith(fields: Record<string, string | File>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  return form;
}

function image(type: string, size: number, name = "photo"): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe("parseRecipeForm", () => {
  it("accepts a valid payload without a photo", () => {
    const result = parseRecipeForm(formWith({ payload: JSON.stringify(validPayload) }));

    expect(result).toEqual({ ok: true, input: validPayload, photo: null, removePhoto: false });
  });

  it("accepts a valid photo and keeps its extension", () => {
    const result = parseRecipeForm(
      formWith({ payload: JSON.stringify(validPayload), photo: image("image/png", 1024 * 1024) }),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.photo?.ext).toBe("png");
      expect(result.photo?.file.size).toBe(1024 * 1024);
    }
  });

  it("treats an empty file or empty string as no photo", () => {
    const emptyFile = parseRecipeForm(formWith({ payload: JSON.stringify(validPayload), photo: image("", 0) }));
    const emptyString = parseRecipeForm(formWith({ payload: JSON.stringify(validPayload), photo: "" }));

    expect(emptyFile.ok && emptyFile.photo).toBe(null);
    expect(emptyString.ok && emptyString.photo).toBe(null);
  });

  it("reads removePhoto only as the value 1", () => {
    const yes = parseRecipeForm(formWith({ payload: JSON.stringify(validPayload), removePhoto: "1" }));
    const no = parseRecipeForm(formWith({ payload: JSON.stringify(validPayload), removePhoto: "true" }));

    expect(yes.ok && yes.removePhoto).toBe(true);
    expect(no.ok && no.removePhoto).toBe(false);
  });

  it("rejects a missing, non-JSON or non-object payload under the path payload", () => {
    const cases: Record<string, string>[] = [
      {},
      { payload: "" },
      { payload: "{nie json" },
      { payload: "null" },
      { payload: "[1]" },
    ];
    for (const fields of cases) {
      const result = parseRecipeForm(formWith(fields));

      expect(result.ok).toBe(false);
      expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual(["payload"]);
    }
  });

  it("maps schema issues to dotted field paths with Polish messages", () => {
    const result = parseRecipeForm(
      formWith({
        payload: JSON.stringify({
          ...validPayload,
          name: " ",
          ingredients: [{ ingredientId: OATS_ID, quantity: 0, unit: "g" }],
        }),
      }),
    );

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.issues).toEqual([
      { path: "name", message: "Podaj nazwę przepisu." },
      { path: "ingredients.0.quantity", message: "Ilość musi być większa od zera." },
    ]);
  });

  it("keeps a line's nutrition as numbers and reports a bad value on that line's nutrition path", () => {
    const nutrition = { kcal: "81", protein: "5.4", fat: "0.4", carbs: "14.5" };
    const line = { newName: "Groszek", quantity: "100", unit: "g" };

    const ok = parseRecipeForm(
      formWith({ payload: JSON.stringify({ ...validPayload, ingredients: [{ ...line, nutrition }] }) }),
    );
    expect(ok.ok && ok.input.ingredients[0]?.nutrition).toEqual({ kcal: 81, protein: 5.4, fat: 0.4, carbs: 14.5 });

    const bad = parseRecipeForm(
      formWith({
        payload: JSON.stringify({
          ...validPayload,
          ingredients: [{ ...line, nutrition: { ...nutrition, kcal: "901" } }],
        }),
      }),
    );
    expect(bad).toEqual({
      ok: false,
      issues: [{ path: "ingredients.0.nutrition.kcal", message: "Kalorie muszą wynosić od 0 do 900 kcal na 100 g." }],
    });
  });

  it("rejects a PDF or a too large photo under the path photo, even with a valid payload", () => {
    const pdf = parseRecipeForm(
      formWith({ payload: JSON.stringify(validPayload), photo: image("application/pdf", 1000) }),
    );
    const large = parseRecipeForm(
      formWith({ payload: JSON.stringify(validPayload), photo: image("image/jpeg", PHOTO_MAX_BYTES + 1) }),
    );

    expect(pdf.ok ? [] : pdf.issues).toEqual([
      { path: "photo", message: "Zdjęcie musi być w formacie JPEG, PNG albo WebP." },
    ]);
    expect(large.ok ? [] : large.issues).toEqual([{ path: "photo", message: "Zdjęcie może mieć najwyżej 5 MB." }]);
  });

  it("reports payload and photo problems together", () => {
    const result = parseRecipeForm(
      formWith({ payload: JSON.stringify({ ...validPayload, ingredients: [] }), photo: image("text/plain", 10) }),
    );

    expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual(["ingredients", "photo"]);
  });
});

describe("readRecipeForm", () => {
  it("rejects a body that is not multipart/form-data", async () => {
    const request = new Request("http://localhost/api/recipes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(validPayload),
    });

    const result = await readRecipeForm(request);

    expect(result.ok ? [] : result.issues.map((issue) => issue.path)).toEqual(["payload"]);
  });

  it("reads a multipart body", async () => {
    const request = new Request("http://localhost/api/recipes", {
      method: "POST",
      body: formWith({ payload: JSON.stringify(validPayload) }),
    });

    const result = await readRecipeForm(request);

    expect(result.ok).toBe(true);
  });
});
