import { useRef, useState } from "react";
import type { NutritionField } from "@/lib/services/ingredient-nutrition";
import {
  NO_NUTRITION_ERRORS,
  NUTRITION_NETWORK_ERROR_MESSAGE,
  checkNutritionDraft,
  draftFromValues,
  nutritionSaveFeedback,
  type NutritionDraftErrors,
} from "@/lib/services/ingredient-nutrition-request";
import type { NutritionDraft } from "@/lib/services/nutrition-draft";
import { FIX_FIELDS_MESSAGE } from "@/lib/services/recipe-form";
import type { NutritionValues } from "@/types";

export type NutritionEditorStatus = "idle" | "saving" | "error";

/**
 * A starting state for previews (the kitchen sink): any part of the editor state can be set up front, so
 * every visual state renders without a request.
 */
export interface IngredientNutritionEditorPreview {
  /** Whether the panel starts open. */
  open?: boolean;
  values?: NutritionDraft;
  status?: NutritionEditorStatus;
  errors?: NutritionDraftErrors;
  message?: string | null;
}

interface Options {
  ingredientId: string;
  /** The ingredient's values per 100 g now; `null` while they are not filled in. */
  nutrition: NutritionValues | null;
  preview?: IngredientNutritionEditorPreview;
}

/**
 * State and saving of one ingredient's nutrition on the recipe page. What the member typed is never cleared
 * on an error; the page reloads (to show the fresh macros) only after a successful save.
 */
export function useIngredientNutritionEditor({ ingredientId, nutrition, preview }: Options) {
  const [values, setValues] = useState<NutritionDraft>(() => preview?.values ?? draftFromValues(nutrition));
  const [status, setStatus] = useState<NutritionEditorStatus>(preview?.status ?? "idle");
  const [fieldErrors, setFieldErrors] = useState<NutritionDraftErrors>(preview?.errors ?? NO_NUTRITION_ERRORS);
  const [message, setMessage] = useState<string | null>(preview?.message ?? null);
  const saving = useRef(false);

  /** Takes the per-100 g text of one value; its error goes away, and so does the macros' shared one. */
  function change(field: NutritionField, text: string) {
    setValues((current) => ({ ...current, [field]: text }));
    setFieldErrors((current) => ({ errors: { ...current.errors, [field]: undefined } }));
    setMessage(null);
    if (status === "error") {
      setStatus("idle");
    }
  }

  function fail(next: NutritionDraftErrors, text: string) {
    setFieldErrors(next);
    setMessage(text);
    setStatus("error");
  }

  async function save() {
    if (saving.current) {
      return;
    }

    const check = checkNutritionDraft(values);
    if (!check.ok) {
      fail(check.errors, FIX_FIELDS_MESSAGE);
      return;
    }

    saving.current = true;
    setStatus("saving");
    setFieldErrors(NO_NUTRITION_ERRORS);
    setMessage(null);

    try {
      const response = await fetch(`/api/ingredients/${encodeURIComponent(ingredientId)}/nutrition`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(check.values),
      });
      if (response.ok) {
        // Saved: reload the page (the controls stay disabled) so the macros are computed again; this also
        // drops a ?warning= banner.
        window.location.assign(window.location.pathname);
        return;
      }

      saving.current = false;
      const body: unknown = await response.json().catch(() => null);
      const feedback = nutritionSaveFeedback(response.status, body);
      fail({ errors: feedback.errors, rowError: feedback.rowError }, feedback.message);
    } catch {
      saving.current = false;
      fail(NO_NUTRITION_ERRORS, NUTRITION_NETWORK_ERROR_MESSAGE);
    }
  }

  return { values, status, errors: fieldErrors.errors, rowError: fieldErrors.rowError, message, change, save };
}
