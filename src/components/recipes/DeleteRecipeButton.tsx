import { useState } from "react";
import { Button } from "@/components/ui/button";

interface Props {
  recipeId: string;
  recipeName: string;
}

function errorMessage(status: number): string {
  if (status === 404) {
    return "Ten przepis już nie istnieje.";
  }
  if (status === 401) {
    return "Sesja wygasła. Zaloguj się ponownie.";
  }
  return "Nie udało się usunąć przepisu. Spróbuj ponownie.";
}

/** Permanently deletes the recipe after a confirmation, then returns to the library. */
export default function DeleteRecipeButton({ recipeId, recipeName }: Props) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    if (!window.confirm(`Usunąć przepis «${recipeName}»?`)) {
      return;
    }
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/recipes/${encodeURIComponent(recipeId)}`, { method: "DELETE" });
      if (response.status === 204) {
        window.location.assign("/recipes");
        return;
      }
      setError(errorMessage(response.status));
    } catch {
      setError("Nie udało się usunąć przepisu. Sprawdź połączenie i spróbuj ponownie.");
    }
    setPending(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        variant="destructive"
        className="h-11"
        disabled={pending}
        onClick={() => {
          void handleDelete();
        }}
      >
        {pending ? "Usuwanie…" : "Usuń"}
      </Button>
      <p role="alert" className="text-destructive text-sm empty:hidden">
        {error}
      </p>
    </div>
  );
}
