import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/db/database.types";
import { dbError } from "@/lib/data-access-error";
import type { DailyTarget } from "@/types";

/** Columns of `daily_targets` a `DailyTarget` needs. */
type DailyTargetRow = Pick<Tables<"daily_targets">, "kcal_target" | "meals_per_day" | "effective_from">;

const TARGET_COLUMNS = "kcal_target, meals_per_day, effective_from";

function toDailyTarget(row: DailyTargetRow): DailyTarget {
  return { kcalTarget: row.kcal_target, mealsPerDay: row.meals_per_day, effectiveFrom: row.effective_from };
}

/*
 * Supabase-backed reads and writes of daily targets, run on the member's session: RLS limits every
 * query to the member's own rows, and `user_id` defaults to `auth.uid()` on insert. Both functions
 * throw on Supabase errors; presenting them is up to the caller.
 */

/** The member's target in effect on `date` (`YYYY-MM-DD`), or `null` when none applies yet. */
export async function getTargetForDate(supabase: SupabaseClient<Database>, date: string): Promise<DailyTarget | null> {
  const { data, error } = await supabase
    .from("daily_targets")
    .select(TARGET_COLUMNS)
    .lte("effective_from", date)
    .order("effective_from", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    throw dbError("Failed to load daily target", error);
  }
  return data === null ? null : toDailyTarget(data);
}

/**
 * All of the member's targets, oldest first, in one query. Pick the one in effect on a day with
 * `pickTargetForDate`; use this instead of `getTargetForDate` when several days are looked at.
 */
export async function listTargets(supabase: SupabaseClient<Database>): Promise<DailyTarget[]> {
  const { data, error } = await supabase
    .from("daily_targets")
    .select(TARGET_COLUMNS)
    .order("effective_from", { ascending: true });
  if (error) {
    throw dbError("Failed to load daily targets", error);
  }
  return data.map(toDailyTarget);
}

/**
 * Saves the member's target as in effect from `today` (`YYYY-MM-DD` in the app time zone). A second
 * save on the same day overwrites that day's row; earlier days keep their targets.
 */
export async function saveTargetFromToday(
  supabase: SupabaseClient<Database>,
  input: { kcalTarget: number; mealsPerDay: number },
  today: string,
): Promise<DailyTarget> {
  const { data, error } = await supabase
    .from("daily_targets")
    .upsert(
      {
        effective_from: today,
        kcal_target: input.kcalTarget,
        meals_per_day: input.mealsPerDay,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,effective_from" },
    )
    .select(TARGET_COLUMNS)
    .single();
  if (error) {
    throw dbError("Failed to save daily target", error);
  }
  return toDailyTarget(data);
}
