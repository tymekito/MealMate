import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/db/database.types";
import { loadIngredientCatalog } from "@/lib/services/ingredient-catalog";
import { createSignedInClient, seedIngredientIds } from "./supabase";

// Self-check of the integration wiring: local-only connection, a signed-in RLS-scoped client and the real seed.
describe("integration harness", () => {
  let supabase: SupabaseClient<Database>;
  let ids: Record<string, string>;

  beforeAll(async () => {
    ({ supabase } = await createSignedInClient());
    ids = await seedIngredientIds(supabase, ["jajko", "przyprawa domowa"]);
  });

  it("loads the seed catalog through the repository with real numbers", async () => {
    const catalog = await loadIngredientCatalog(supabase, [ids.jajko, ids["przyprawa domowa"]]);

    const egg = catalog.ingredients.get(ids.jajko);
    expect(egg?.nutritionPer100g).toEqual({ kcal: 143, protein: 12.6, fat: 9.9, carbs: 0.7 });
    expect(egg?.conversions).toEqual({ piece: 60 });

    const spice = catalog.ingredients.get(ids["przyprawa domowa"]);
    expect(spice).toBeDefined();
    expect(spice?.nutritionPer100g).toBeNull();

    expect(catalog.genericConversions).toEqual({ ml: 1, tbsp: 15, tsp: 5, cup: 250 });
  });

  it("delivers numeric columns as JS numbers, not strings", async () => {
    const catalog = await loadIngredientCatalog(supabase, [ids.jajko]);
    const egg = catalog.ingredients.get(ids.jajko);

    for (const value of Object.values(egg?.nutritionPer100g ?? {})) {
      expect(typeof value).toBe("number");
    }
    expect(Object.keys(egg?.nutritionPer100g ?? {})).toHaveLength(4);
    expect(typeof egg?.conversions.piece).toBe("number");
    for (const factor of Object.values(catalog.genericConversions)) {
      expect(typeof factor).toBe("number");
    }
  });
});
