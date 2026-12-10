import { useState } from "react";
import type { NutritionField } from "@/lib/services/ingredient-nutrition";
import {
  nutritionFieldTexts,
  per100gTextAfterEdit,
  type NutritionColumn,
  type NutritionDraft,
  type NutritionEdit,
  type NutritionFieldTexts,
} from "@/lib/services/nutrition-draft";

interface Options {
  values: NutritionDraft;
  /** Gets the per-100 g text of a field, whichever column the member typed in. */
  onChange: (field: NutritionField, text: string) => void;
  defaultOpen: boolean;
  /** Errors are never left hidden: the panel opens when one appears. */
  hasErrors: boolean;
}

/**
 * State of the nutrition fields: whether the panel is open, and which input is being typed in (it keeps
 * its exact text while the other column is derived from it; on blur both come from the stored value).
 */
export function useNutritionFields({ values, onChange, defaultOpen, hasErrors }: Options) {
  const [open, setOpen] = useState(defaultOpen || hasErrors);
  const [edit, setEdit] = useState<NutritionEdit | null>(null);

  // Adjusting state while rendering (not in an effect): an error that appears opens the panel once.
  const [hadErrors, setHadErrors] = useState(hasErrors);
  if (hasErrors !== hadErrors) {
    setHadErrors(hasErrors);
    if (hasErrors) {
      setOpen(true);
    }
  }

  function texts(field: NutritionField): NutritionFieldTexts {
    return nutritionFieldTexts(field, values[field], edit);
  }

  function changeColumn(field: NutritionField, column: NutritionColumn, text: string) {
    setEdit({ field, column, text });
    onChange(field, per100gTextAfterEdit(field, column, text));
  }

  function endEdit() {
    setEdit(null);
  }

  function toggle() {
    setOpen((current) => !current);
  }

  return { open, toggle, texts, changeColumn, endEdit };
}
