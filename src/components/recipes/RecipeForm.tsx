import React, { useId } from "react";
import { CircleAlert, Plus, Trash2, TriangleAlert } from "lucide-react";
import { useRecipeForm, type RecipeFormInitial, type RecipeFormPreview } from "@/components/hooks/useRecipeForm";
import { FieldError } from "@/components/recipes/FieldError";
import { IngredientNutritionFields } from "@/components/recipes/IngredientNutritionFields";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Constants } from "@/db/database.types";
import { describedBy } from "@/lib/aria";
import { EMPTY_NUTRITION_DRAFT } from "@/lib/services/nutrition-draft";
import type { IngredientOption } from "@/lib/services/recipe-form";
import { unitLabel } from "@/lib/services/recipes";
import type { MeasureUnit } from "@/types";

interface Props {
  mode: "create" | "edit";
  ingredients: IngredientOption[];
  initial?: RecipeFormInitial;
  /** Signed URL of the recipe's current photo (edit mode). */
  photoUrl?: string;
  /** Kitchen sink only: start in a given state instead of an empty or loaded form. */
  preview?: RecipeFormPreview;
}

const UNITS = Constants.public.Enums.measure_unit;

// A native <select> styled like the shadcn Input (role tokens only).
const selectClass =
  "border-input dark:bg-input/30 focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 h-11 w-full min-w-0 rounded-md border bg-transparent px-3 text-base shadow-xs transition outline-none focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm";

/**
 * The recipe form, the same fields for adding and editing: name, servings, ingredient rows with
 * catalog suggestions (an unknown name becomes a new ingredient), steps and a photo. Validation
 * messages sit next to their fields; nothing typed is lost on an error.
 */
export default function RecipeForm({ mode, ingredients, initial, photoUrl, preview }: Props) {
  const form = useRecipeForm({ mode, ingredients, initial, preview });
  const { fieldErrors, status } = form;
  const saving = status === "saving";
  const id = useId();
  const ids = {
    name: `${id}-name`,
    servings: `${id}-servings`,
    steps: `${id}-steps`,
    stepsHint: `${id}-steps-hint`,
    photo: `${id}-photo`,
    photoHint: `${id}-photo-hint`,
    ingredients: `${id}-ingredients`,
    options: `${id}-ingredient-options`,
    error: (field: string) => `${id}-${field}-error`,
    row: (key: string, field: string) => `${id}-${key}-${field}`,
  };
  const hasPhoto = mode === "edit" && (photoUrl !== undefined || Boolean(initial?.photoPath));

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    void form.submit();
  }

  return (
    <form className="flex flex-col gap-6" noValidate onSubmit={handleSubmit} aria-busy={saving}>
      <Card className="backdrop-blur-xl">
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <Label htmlFor={ids.name}>Nazwa przepisu</Label>
            <Input
              id={ids.name}
              value={form.name}
              onChange={(e) => {
                form.setName(e.target.value);
              }}
              placeholder="np. Owsianka z jabłkiem"
              autoComplete="off"
              className="h-11"
              aria-invalid={fieldErrors.fields.name !== undefined}
              aria-describedby={describedBy(fieldErrors.fields.name !== undefined && ids.error("name"))}
            />
            <FieldError id={ids.error("name")} message={fieldErrors.fields.name} />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor={ids.servings}>Liczba porcji</Label>
            <Input
              id={ids.servings}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={form.servings}
              onChange={(e) => {
                form.setServings(e.target.value);
              }}
              placeholder="np. 2"
              className="h-11 max-w-32"
              aria-invalid={fieldErrors.fields.servings !== undefined}
              aria-describedby={describedBy(fieldErrors.fields.servings !== undefined && ids.error("servings"))}
            />
            <FieldError id={ids.error("servings")} message={fieldErrors.fields.servings} />
          </div>
        </CardContent>
      </Card>

      <Card className="backdrop-blur-xl">
        <CardHeader>
          <CardTitle>
            <h2 id={ids.ingredients}>Składniki</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <FieldError id={ids.error("ingredients")} message={fieldErrors.fields.ingredients} />

          {form.rows.length > 0 && (
            <ul className="flex flex-col gap-3" aria-labelledby={ids.ingredients}>
              {form.rows.map((row, index) => {
                const number = index + 1;
                const errors = fieldErrors.rows[row.key] ?? {};
                const ref = row.ingredientText.trim() === "" ? null : form.match(row.ingredientText);
                const needsNutrition = ref !== null && form.needsNutrition(ref);
                const nutritionHint =
                  ref !== null && "newName" in ref
                    ? "nowy składnik — brak wartości odżywczych"
                    : "składnik bez wartości odżywczych w katalogu";
                const nutritionErrors = {
                  kcal: errors.nutritionKcal,
                  protein: errors.nutritionProtein,
                  fat: errors.nutritionFat,
                  carbs: errors.nutritionCarbs,
                };
                const rowErrorId = errors.row !== undefined && ids.row(row.key, "row-error");
                const ingredientErrorId = errors.ingredient !== undefined && ids.row(row.key, "ingredient-error");
                const quantityErrorId = errors.quantity !== undefined && ids.row(row.key, "quantity-error");
                const unitErrorId = errors.unit !== undefined && ids.row(row.key, "unit-error");
                const newHintId = needsNutrition && ids.row(row.key, "new-hint");

                return (
                  <li key={row.key} className="bg-muted/30 flex flex-col gap-3 rounded-lg border p-3">
                    <div className="flex flex-col gap-2">
                      <Label htmlFor={ids.row(row.key, "ingredient")}>Składnik {number}</Label>
                      <Input
                        id={ids.row(row.key, "ingredient")}
                        list={ids.options}
                        value={row.ingredientText}
                        onChange={(e) => {
                          form.updateRow(row.key, { ingredientText: e.target.value });
                        }}
                        placeholder="Zacznij pisać, np. mleko"
                        autoComplete="off"
                        className="h-11"
                        aria-invalid={errors.ingredient !== undefined || errors.row !== undefined}
                        aria-describedby={describedBy(ingredientErrorId, rowErrorId, newHintId)}
                      />
                      <FieldError id={ids.row(row.key, "ingredient-error")} message={errors.ingredient} />
                      {needsNutrition && (
                        <div className="border-warning/40 bg-warning/10 flex flex-col gap-3 rounded-lg border p-3">
                          <p id={ids.row(row.key, "new-hint")} className="text-warning flex items-start gap-2 text-sm">
                            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            {nutritionHint}
                          </p>
                          <IngredientNutritionFields
                            idPrefix={ids.row(row.key, "nutrition")}
                            values={row.nutrition ?? EMPTY_NUTRITION_DRAFT}
                            onChange={(field, text) => {
                              form.updateRow(row.key, {
                                nutrition: { ...(row.nutrition ?? EMPTY_NUTRITION_DRAFT), [field]: text },
                              });
                            }}
                            errors={nutritionErrors}
                            rowError={errors.nutrition}
                            // Starts open when values were typed (or a preview sets them up); errors open it too.
                            defaultOpen={row.nutrition !== undefined}
                            disabled={saving}
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex items-end gap-2">
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <Label htmlFor={ids.row(row.key, "quantity")}>Ilość</Label>
                        <Input
                          id={ids.row(row.key, "quantity")}
                          inputMode="decimal"
                          value={row.quantity}
                          onChange={(e) => {
                            form.updateRow(row.key, { quantity: e.target.value });
                          }}
                          placeholder="np. 1,5"
                          autoComplete="off"
                          className="h-11"
                          aria-invalid={errors.quantity !== undefined}
                          aria-describedby={describedBy(quantityErrorId)}
                        />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <Label htmlFor={ids.row(row.key, "unit")}>Jednostka</Label>
                        <select
                          id={ids.row(row.key, "unit")}
                          value={row.unit}
                          onChange={(e) => {
                            form.updateRow(row.key, { unit: e.target.value as MeasureUnit });
                          }}
                          className={selectClass}
                          aria-invalid={errors.unit !== undefined}
                          aria-describedby={describedBy(unitErrorId)}
                        >
                          {UNITS.map((unit) => (
                            <option key={unit} value={unit} className="bg-popover text-popover-foreground">
                              {unitLabel(unit)}
                            </option>
                          ))}
                        </select>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground hover:text-destructive size-11"
                        aria-label={`Usuń składnik ${String(number)}`}
                        onClick={() => {
                          form.removeRow(row.key);
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                    <FieldError id={ids.row(row.key, "quantity-error")} message={errors.quantity} />
                    <FieldError id={ids.row(row.key, "unit-error")} message={errors.unit} />
                    <FieldError id={ids.row(row.key, "row-error")} message={errors.row} />
                  </li>
                );
              })}
            </ul>
          )}

          <datalist id={ids.options}>
            {ingredients.map((option) => (
              <option key={option.id} value={option.name} />
            ))}
          </datalist>

          <Button type="button" variant="outline" className="h-11 self-start" onClick={form.addRow}>
            <Plus aria-hidden="true" />
            Dodaj składnik
          </Button>
        </CardContent>
      </Card>

      <Card className="backdrop-blur-xl">
        <CardHeader>
          <CardTitle>
            <h2>Przygotowanie</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <Label htmlFor={ids.steps}>Kroki przygotowania</Label>
          <Textarea
            id={ids.steps}
            value={form.steps}
            onChange={(e) => {
              form.setSteps(e.target.value);
            }}
            rows={6}
            placeholder={"Zagotuj mleko.\nWsyp płatki."}
            className="min-h-32"
            aria-invalid={fieldErrors.fields.steps !== undefined}
            aria-describedby={describedBy(ids.stepsHint, fieldErrors.fields.steps !== undefined && ids.error("steps"))}
          />
          <p id={ids.stepsHint} className="text-muted-foreground text-sm">
            Jeden krok w linii.
          </p>
          <FieldError id={ids.error("steps")} message={fieldErrors.fields.steps} />
        </CardContent>
      </Card>

      <Card className="backdrop-blur-xl">
        <CardHeader>
          <CardTitle>
            <h2>Zdjęcie</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {hasPhoto && form.photo === null && !form.removePhoto && (
            <>
              {photoUrl !== undefined && (
                <img
                  src={photoUrl}
                  alt="Obecne zdjęcie przepisu"
                  className="aspect-video w-full rounded-xl object-cover"
                />
              )}
              <Button
                type="button"
                variant="outline"
                className="h-11 self-start"
                onClick={() => {
                  form.setRemovePhoto(true);
                }}
              >
                Usuń zdjęcie
              </Button>
            </>
          )}

          {hasPhoto && form.photo === null && form.removePhoto && (
            <div className="bg-muted/50 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
              <p>Zdjęcie zostanie usunięte po zapisaniu.</p>
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => {
                  form.setRemovePhoto(false);
                }}
              >
                Cofnij
              </Button>
            </div>
          )}

          <div className="flex flex-col gap-2">
            <Label htmlFor={ids.photo}>{hasPhoto ? "Nowe zdjęcie" : "Dodaj zdjęcie"}</Label>
            <Input
              id={ids.photo}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                form.setPhoto(e.target.files?.[0] ?? null);
              }}
              className="h-11 py-2"
              aria-invalid={fieldErrors.fields.photo !== undefined}
              aria-describedby={describedBy(
                ids.photoHint,
                fieldErrors.fields.photo !== undefined && ids.error("photo"),
              )}
            />
            <p id={ids.photoHint} className="text-muted-foreground text-sm">
              {form.photo === null
                ? "JPEG, PNG albo WebP, najwyżej 5 MB."
                : `Wybrane: ${form.photo.name}${hasPhoto ? " — zastąpi obecne zdjęcie" : ""}`}
            </p>
            <FieldError id={ids.error("photo")} message={fieldErrors.fields.photo} />
          </div>
        </CardContent>
      </Card>

      <div role="alert">
        {form.formError !== null && (
          <p className="text-destructive flex items-start gap-2">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {form.formError}
          </p>
        )}
      </div>

      <Button type="submit" className="h-11 self-start" disabled={saving}>
        {saving ? "Zapisywanie…" : mode === "create" ? "Dodaj przepis" : "Zapisz zmiany"}
      </Button>
    </form>
  );
}
