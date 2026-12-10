import type { SubmitEvent } from "react";
import { CircleAlert } from "lucide-react";
import {
  useIngredientNutritionEditor,
  type IngredientNutritionEditorPreview,
} from "@/components/hooks/useIngredientNutritionEditor";
import { IngredientNutritionFields } from "@/components/recipes/IngredientNutritionFields";
import { Button } from "@/components/ui/button";
import type { NutritionValues } from "@/types";

interface Props {
  ingredientId: string;
  /** Names the group for assistive technology: the page has one such editor per ingredient line. */
  ingredientName: string;
  /** Prefix of the ids of this editor's elements; unique per ingredient line on the page. */
  idPrefix: string;
  /** The ingredient's values per 100 g now; `null` while they are not filled in. */
  nutrition: NutritionValues | null;
  /** Kitchen sink only: start in a given state instead of a collapsed editor. */
  preview?: IngredientNutritionEditorPreview;
}

/**
 * Fills in or corrects the nutrition values of one ingredient from the recipe page: a toggle ("Uzupełnij"
 * without values, "Edytuj" with them) that opens the shared fields and a save button. The values belong to
 * the shared catalog, so saving changes them for every recipe; the page then reloads to show fresh macros.
 */
export default function IngredientNutritionEditor({
  ingredientId,
  ingredientName,
  idPrefix,
  nutrition,
  preview,
}: Props) {
  const editor = useIngredientNutritionEditor({ ingredientId, nutrition, preview });
  const saving = editor.status === "saving";

  function handleSubmit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    void editor.save();
  }

  return (
    <div role="group" aria-label={`Wartości odżywcze: ${ingredientName}`}>
      <form noValidate onSubmit={handleSubmit} aria-busy={saving}>
        <IngredientNutritionFields
          idPrefix={idPrefix}
          values={editor.values}
          onChange={editor.change}
          errors={editor.errors}
          rowError={editor.rowError}
          toggleLabel={nutrition === null ? "Uzupełnij" : "Edytuj"}
          defaultOpen={preview?.open ?? false}
          disabled={saving}
        >
          <Button type="submit" className="h-11 self-start" disabled={saving}>
            {saving ? "Zapisywanie…" : "Zapisz wartości"}
          </Button>
          <div role="alert">
            {editor.message !== null && (
              <p className="text-destructive flex items-start gap-2 text-sm">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {editor.message}
              </p>
            )}
          </div>
        </IngredientNutritionFields>
      </form>
    </div>
  );
}
