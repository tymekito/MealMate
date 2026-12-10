import { useMemo, useRef, useState } from "react";
import {
  EMPTY_FIELD_ERRORS,
  FIX_FIELDS_MESSAGE,
  NETWORK_ERROR_MESSAGE,
  NUTRITION_ROW_ERROR_FIELDS,
  buildRecipePayload,
  createIngredientMatcher,
  createNutritionEligibility,
  issuesToFieldErrors,
  recipeHref,
  rowsFromRecipe,
  saveErrorMessage,
  validateRecipeForm,
  type IngredientOption,
  type RecipeFieldErrors,
  type RecipeFormField,
  type RecipeFormRow,
  type RecipeRowField,
} from "@/lib/services/recipe-form";
import { validatePhoto } from "@/lib/services/recipes";
import type { RecipeDetail, RecipeValidationIssue } from "@/types";

export type RecipeFormStatus = "idle" | "saving" | "error";

/** A saved recipe as the form starts from (macros are not needed). */
export type RecipeFormInitial = Omit<RecipeDetail, "summary">;

/**
 * A starting state for previews (the kitchen sink): any part of the form state can be set up
 * front, so every visual state renders without a request.
 */
export interface RecipeFormPreview {
  name?: string;
  servings?: string;
  steps?: string;
  rows?: RecipeFormRow[];
  removePhoto?: boolean;
  status?: RecipeFormStatus;
  fieldErrors?: RecipeFieldErrors;
  formError?: string | null;
}

interface Options {
  mode: "create" | "edit";
  ingredients: IngredientOption[];
  initial?: RecipeFormInitial;
  preview?: RecipeFormPreview;
}

type RowPatch = Partial<Omit<RecipeFormRow, "key">>;

// The error targets cleared when a row field changes (any nutrition value clears all of them: the macros are checked together).
const ROW_FIELD_FOR: Record<keyof RowPatch, readonly RecipeRowField[]> = {
  ingredientText: ["ingredient"],
  quantity: ["quantity"],
  unit: ["unit"],
  nutrition: NUTRITION_ROW_ERROR_FIELDS,
};

function emptyRow(key: string): RecipeFormRow {
  return { key, ingredientText: "", quantity: "", unit: "g" };
}

function isIssueList(value: unknown): value is RecipeValidationIssue[] {
  return (
    Array.isArray(value) &&
    value.every(
      (issue: unknown) =>
        typeof issue === "object" &&
        issue !== null &&
        typeof (issue as { path?: unknown }).path === "string" &&
        typeof (issue as { message?: unknown }).message === "string",
    )
  );
}

/**
 * State and submission of the recipe form (create and edit). What the member typed is never
 * cleared on an error; it only leaves the page after a successful save.
 */
export function useRecipeForm({ mode, ingredients, initial, preview }: Options) {
  const [name, setNameValue] = useState(preview?.name ?? initial?.name ?? "");
  const [servings, setServingsValue] = useState(preview?.servings ?? (initial ? String(initial.servings) : ""));
  const [steps, setStepsValue] = useState(preview?.steps ?? initial?.steps ?? "");
  const [rows, setRows] = useState<RecipeFormRow[]>(
    () => preview?.rows ?? (initial ? rowsFromRecipe(initial.ingredients) : [emptyRow("row-0")]),
  );
  const [photo, setPhotoValue] = useState<File | null>(null);
  const [removePhoto, setRemovePhotoValue] = useState(preview?.removePhoto ?? false);
  const [status, setStatus] = useState<RecipeFormStatus>(preview?.status ?? "idle");
  const [fieldErrors, setFieldErrors] = useState<RecipeFieldErrors>(preview?.fieldErrors ?? EMPTY_FIELD_ERRORS);
  const [formError, setFormError] = useState<string | null>(preview?.formError ?? null);

  const nextRowId = useRef(0);
  const saving = useRef(false);

  const match = useMemo(() => createIngredientMatcher(ingredients), [ingredients]);
  const needsNutrition = useMemo(() => createNutritionEligibility(ingredients), [ingredients]);

  function clearField(field: RecipeFormField) {
    setFieldErrors((current) =>
      current.fields[field] === undefined ? current : { ...current, fields: { ...current.fields, [field]: undefined } },
    );
  }

  function setName(value: string) {
    setNameValue(value);
    clearField("name");
  }

  function setServings(value: string) {
    setServingsValue(value);
    clearField("servings");
  }

  function setSteps(value: string) {
    setStepsValue(value);
    clearField("steps");
  }

  function addRow() {
    nextRowId.current += 1;
    const key = `new-${String(nextRowId.current)}`;
    setRows((current) => [...current, emptyRow(key)]);
    clearField("ingredients");
  }

  function removeRow(key: string) {
    setRows((current) => current.filter((row) => row.key !== key));
    setFieldErrors((current) => ({ ...current, rows: { ...current.rows, [key]: undefined } }));
  }

  function updateRow(key: string, patch: RowPatch) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    setFieldErrors((current) => {
      const rowErrors = current.rows[key];
      if (rowErrors === undefined) {
        return current;
      }
      const next = { ...rowErrors, row: undefined };
      for (const field of Object.keys(patch) as (keyof RowPatch)[]) {
        for (const target of ROW_FIELD_FOR[field]) {
          next[target] = undefined;
        }
      }
      return { ...current, rows: { ...current.rows, [key]: next } };
    });
    clearField("ingredients");
  }

  /** Picks a new photo (it replaces a pending removal) or clears the choice; checked right away. */
  function setPhoto(file: File | null) {
    setPhotoValue(file);
    if (file !== null) {
      setRemovePhotoValue(false);
    }
    const check = file === null ? null : validatePhoto(file);
    setFieldErrors((current) => ({
      ...current,
      fields: { ...current.fields, photo: check !== null && !check.ok ? check.message : undefined },
    }));
  }

  function setRemovePhoto(value: boolean) {
    setRemovePhotoValue(value);
  }

  function showIssues(issues: RecipeValidationIssue[], rowKeys: string[]) {
    const { fieldErrors: next, general } = issuesToFieldErrors(issues, rowKeys);
    const placed = Object.values(next.fields).some(Boolean) || Object.keys(next.rows).length > 0;
    setFieldErrors(next);
    setFormError([...general, ...(placed ? [FIX_FIELDS_MESSAGE] : [])].join(" "));
    setStatus("error");
  }

  function fail(message: string) {
    setFormError(message);
    setStatus("error");
  }

  async function submit() {
    if (saving.current) {
      return;
    }

    const { payload, rowKeys, nutritionIssues } = buildRecipePayload(
      { name, servings, steps, rows },
      match,
      needsNutrition,
    );
    const issues = [...nutritionIssues, ...validateRecipeForm(payload, photo)];
    if (issues.length > 0) {
      showIssues(issues, rowKeys);
      return;
    }

    saving.current = true;
    setStatus("saving");
    setFieldErrors(EMPTY_FIELD_ERRORS);
    setFormError(null);

    const form = new FormData();
    form.set("payload", JSON.stringify(payload));
    if (photo !== null) {
      form.set("photo", photo);
    } else if (removePhoto) {
      form.set("removePhoto", "1");
    }

    const editId = mode === "edit" ? initial?.id : undefined;
    const url = editId === undefined ? "/api/recipes" : `/api/recipes/${encodeURIComponent(editId)}`;

    try {
      const response = await fetch(url, { method: editId === undefined ? "POST" : "PUT", body: form });
      const body = (await response.json().catch(() => null)) as {
        id?: unknown;
        warning?: unknown;
        error?: unknown;
        issues?: unknown;
      } | null;

      if (response.ok) {
        // Saved: leave the page (the button stays disabled), even if the body is not what we expect.
        const id = typeof body?.id === "string" ? body.id : editId;
        const warning = typeof body?.warning === "string" ? body.warning : null;
        window.location.assign(id === undefined ? "/recipes" : recipeHref(id, warning));
        return;
      }

      saving.current = false;
      if (response.status === 400 && body?.error === "validation" && isIssueList(body.issues)) {
        showIssues(body.issues, rowKeys);
        return;
      }
      fail(saveErrorMessage(response.status));
    } catch {
      saving.current = false;
      fail(NETWORK_ERROR_MESSAGE);
    }
  }

  return {
    name,
    servings,
    steps,
    rows,
    photo,
    removePhoto,
    status,
    fieldErrors,
    formError,
    match,
    needsNutrition,
    setName,
    setServings,
    setSteps,
    addRow,
    removeRow,
    updateRow,
    setPhoto,
    setRemovePhoto,
    submit,
  };
}
