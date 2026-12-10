import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useNutritionFields } from "@/components/hooks/useNutritionFields";
import { FieldError } from "@/components/recipes/FieldError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describedBy } from "@/lib/aria";
import { NUTRITION_FIELDS, type NutritionField } from "@/lib/services/ingredient-nutrition";
import type { NutritionDraft } from "@/lib/services/nutrition-draft";
import { cn } from "@/lib/utils";

export interface IngredientNutritionFieldsProps {
  /** Prefix of every element id (toggle, panel, inputs, error messages); unique per instance on the page. */
  idPrefix: string;
  /** The four values per 100 g as typed (a Polish comma or a dot for the macros). */
  values: NutritionDraft;
  /** Gets the per-100 g text of a field, whichever column (per 100 g or per 1 kg) the member typed in. */
  onChange: (field: NutritionField, text: string) => void;
  /** Error under a single field. */
  errors?: Partial<Record<NutritionField, string>>;
  /** Error about the values together (e.g. the macros add up to too much). */
  rowError?: string;
  /** The toggle button's text, e.g. "Uzupełnij wartości" or "Edytuj". */
  toggleLabel?: string;
  /** Whether the panel starts open; it opens by itself when an error appears. */
  defaultOpen?: boolean;
  disabled?: boolean;
  className?: string;
  /** Shown at the end of the panel, below the fields (e.g. the caller's save button); hidden with the panel. */
  children?: ReactNode;
}

const FIELD_META: Record<NutritionField, { name: string; unit: string; inputMode: "numeric" | "decimal" }> = {
  kcal: { name: "Kalorie", unit: "kcal", inputMode: "numeric" },
  protein: { name: "Białko", unit: "g", inputMode: "decimal" },
  fat: { name: "Tłuszcz", unit: "g", inputMode: "decimal" },
  carbs: { name: "Węglowodany", unit: "g", inputMode: "decimal" },
};

/**
 * A toggle button and, under it, the four nutrition values of an ingredient (kcal, protein, fat, carbs),
 * each as an input per 100 g and one per 1 kg side by side. Only the per-100 g value is passed on; editing
 * one column derives the other, and the column being typed in is not rewritten. It knows nothing about
 * recipes or saving: the caller owns the values and the errors.
 */
export function IngredientNutritionFields({
  idPrefix,
  values,
  onChange,
  errors = {},
  rowError,
  toggleLabel = "Uzupełnij wartości",
  defaultOpen = false,
  disabled = false,
  className,
  children,
}: IngredientNutritionFieldsProps) {
  const hasErrors = rowError !== undefined || NUTRITION_FIELDS.some((field) => errors[field] !== undefined);
  const { open, toggle, texts, changeColumn, endEdit } = useNutritionFields({
    values,
    onChange,
    defaultOpen,
    hasErrors,
  });
  const panelId = `${idPrefix}-panel`;
  const rowErrorId = `${idPrefix}-row-error`;

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <Button
        type="button"
        variant="outline"
        className="h-11 self-start"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        {toggleLabel}
        <ChevronDown className={cn("transition-transform", open && "rotate-180")} aria-hidden="true" />
      </Button>

      <div id={panelId} hidden={!open} className="flex flex-col gap-4">
        {NUTRITION_FIELDS.map((field) => {
          const { name, unit, inputMode } = FIELD_META[field];
          const fieldTexts = texts(field);
          const fieldError = errors[field];
          const fieldErrorId = `${idPrefix}-${field}-error`;
          // The macros add up to a limit together, so their inputs share the row-level message.
          const rowErrorForField = field !== "kcal" && rowError !== undefined;
          const invalid = fieldError !== undefined || rowErrorForField;
          const describedByIds = describedBy(fieldError !== undefined && fieldErrorId, rowErrorForField && rowErrorId);

          return (
            <fieldset key={field} className="flex min-w-0 flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">
                {name} <span className="text-muted-foreground font-normal">({unit})</span>
              </legend>
              <div className="flex gap-2">
                {(
                  [
                    { column: "per100g", label: "na 100 g" },
                    { column: "perKg", label: "na 1 kg" },
                  ] as const
                ).map(({ column, label }) => {
                  const inputId = `${idPrefix}-${field}-${column}`;
                  return (
                    <div key={column} className="flex min-w-0 flex-1 flex-col gap-2">
                      <Label htmlFor={inputId} className="text-muted-foreground text-xs">
                        <span className="sr-only">{name} </span>
                        {label}
                      </Label>
                      <Input
                        id={inputId}
                        inputMode={inputMode}
                        value={fieldTexts[column]}
                        onChange={(e) => {
                          changeColumn(field, column, e.target.value);
                        }}
                        onBlur={endEdit}
                        placeholder="0"
                        autoComplete="off"
                        disabled={disabled}
                        className="h-11"
                        aria-invalid={invalid}
                        aria-describedby={describedByIds}
                      />
                    </div>
                  );
                })}
              </div>
              <FieldError id={fieldErrorId} message={fieldError} />
            </fieldset>
          );
        })}
        <FieldError id={rowErrorId} message={rowError} />
        {children}
      </div>
    </div>
  );
}
