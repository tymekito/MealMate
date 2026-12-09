import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@/db/database.types";
import { todayInAppTimeZone } from "@/lib/services/daily-targets";
import { getTargetForDate } from "@/lib/services/daily-targets-repository";
import { POST } from "@/pages/api/preferences";
import { formRequest, jsonRequest, redirectTarget, routeContext } from "@/test/integration/route-context";
import { createSignedInClient } from "@/test/integration/supabase";

const holder = vi.hoisted(() => ({ client: null as SupabaseClient<Database> | null }));
vi.mock("@/lib/supabase", () => ({ createClient: () => holder.client }));

/*
 * The daily target form (`POST /api/preferences`) through the real handler and the local database.
 *
 * All saves in this file land on the same (user, today) row, so each `it` saves its own baseline
 * first and asserts relative to it, never on a value left by another `it`.
 *
 * Expected messages are the schema's literals in daily-targets.ts; expected values are hand-derived
 * from the inputs.
 */
describe("daily target form route", () => {
  let supabase: SupabaseClient<Database>;
  let userId: string;

  beforeAll(async () => {
    ({ supabase, userId } = await createSignedInClient());
    holder.client = supabase;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    holder.client = supabase;
  });

  function submit(fields: Record<string, string>) {
    return POST(routeContext({ request: formRequest("/api/preferences", fields), userId }));
  }

  async function saveBaseline(kcalTarget: string, mealsPerDay: string) {
    const saved = redirectTarget(await submit({ kcalTarget, mealsPerDay }));
    expect(saved.pathname).toBe("/dashboard");
  }

  async function readToday() {
    return getTargetForDate(supabase, todayInAppTimeZone());
  }

  it("saves a valid form: trimmed text becomes integers and the redirect goes to the dashboard", async () => {
    const response = await submit({ kcalTarget: " 2000 ", mealsPerDay: "4" });

    const target = redirectTarget(response);
    expect(target.status).toBe(302);
    expect(target.pathname).toBe("/dashboard");
    expect(target.searchParams.get("saved")).toBeNull();
    expect(await readToday()).toMatchObject({ kcalTarget: 2000, mealsPerDay: 4 });
  });

  it("returns to the plan day given in next after a valid save", async () => {
    const target = redirectTarget(await submit({ kcalTarget: "2000", mealsPerDay: "4", next: "/plan/2026-12-09" }));

    expect(target.status).toBe(302);
    expect(target.pathname).toBe("/plan/2026-12-09");
    expect(await readToday()).toMatchObject({ kcalTarget: 2000, mealsPerDay: 4 });
  });

  it.each(["//evil.com", "https://evil.com", "/settings", "/plan/2026-02-30", "/dashboard?x=1"])(
    "ignores the disallowed next %s and returns to the dashboard",
    async (next) => {
      const target = redirectTarget(await submit({ kcalTarget: "2000", mealsPerDay: "4", next }));

      expect(target.pathname).toBe("/dashboard");
      expect(target.searchParams.size).toBe(0);
    },
  );

  it("a second save on the same day overwrites the first", async () => {
    await saveBaseline("2000", "4");

    await saveBaseline("2200", "3");

    expect(await readToday()).toMatchObject({ kcalTarget: 2200, mealsPerDay: 3 });
  });

  it("rejects a kcal target below the minimum with the range message and keeps the saved target", async () => {
    await saveBaseline("2000", "4");

    const target = redirectTarget(await submit({ kcalTarget: "799", mealsPerDay: "4" }));

    expect(target.status).toBe(302);
    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("error")).toBe("Dzienny cel kalorii musi wynosić od 800 do 6000 kcal.");
    expect(target.searchParams.get("saved")).toBeNull();
    expect(await readToday()).toMatchObject({ kcalTarget: 2000, mealsPerDay: 4 });
  });

  it("keeps next on the settings redirect when validation fails", async () => {
    await saveBaseline("2000", "4");

    const target = redirectTarget(await submit({ kcalTarget: "799", mealsPerDay: "4", next: "/plan/2026-12-09" }));

    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("error")).toBe("Dzienny cel kalorii musi wynosić od 800 do 6000 kcal.");
    expect(target.searchParams.get("next")).toBe("/plan/2026-12-09");
    expect(await readToday()).toMatchObject({ kcalTarget: 2000, mealsPerDay: 4 });
  });

  it("replaces a disallowed next with the dashboard on the settings redirect when validation fails", async () => {
    const target = redirectTarget(await submit({ kcalTarget: "799", mealsPerDay: "4", next: "//evil.com" }));

    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("error")).toBe("Dzienny cel kalorii musi wynosić od 800 do 6000 kcal.");
    expect(target.searchParams.get("next")).toBe("/dashboard");
  });

  it("when saving fails: logs the error, answers with the save message and keeps next", async () => {
    await saveBaseline("2000", "4");
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failingClient = {
      from: () => ({
        upsert: () => ({
          select: () => ({ single: () => Promise.resolve({ data: null, error: { message: "write refused" } }) }),
        }),
      }),
    } as unknown as SupabaseClient<Database>;
    holder.client = failingClient;

    let target: ReturnType<typeof redirectTarget>;
    try {
      target = redirectTarget(await submit({ kcalTarget: "2500", mealsPerDay: "3", next: "/plan/2026-12-09" }));
    } finally {
      holder.client = supabase;
    }

    expect(target.status).toBe(302);
    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("error")).toBe("Nie udało się zapisać celu");
    expect(target.searchParams.get("next")).toBe("/plan/2026-12-09");
    expect(errorLog).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorLog.mock.calls[0]?.[0])) as { level: string; message: string };
    expect(logged).toMatchObject({ level: "error", message: "Failed to save daily target" });
    expect(await readToday()).toMatchObject({ kcalTarget: 2000, mealsPerDay: 4 });
  });

  it("rejects a comma decimal as not a number and keeps the saved target", async () => {
    await saveBaseline("2000", "4");

    const target = redirectTarget(await submit({ kcalTarget: "2000,5", mealsPerDay: "4" }));

    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("error")).toBe("Dzienny cel kalorii musi być liczbą.");
    expect(await readToday()).toMatchObject({ kcalTarget: 2000, mealsPerDay: 4 });
  });

  it("rejects a missing meals per day and keeps the saved target", async () => {
    await saveBaseline("2000", "4");

    const target = redirectTarget(await submit({ kcalTarget: "2500" }));

    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("error")).toBe("Podaj liczbę posiłków.");
    expect(await readToday()).toMatchObject({ kcalTarget: 2000, mealsPerDay: 4 });
  });

  it("answers a body that is not a form with a readable redirect, not a 500, and keeps the saved target", async () => {
    await saveBaseline("2000", "4");

    const response = await POST(
      routeContext({ request: jsonRequest("/api/preferences", "POST", { kcalTarget: 2500, mealsPerDay: 3 }), userId }),
    );

    const target = redirectTarget(response);
    expect(target.status).toBe(302);
    expect(target.pathname).toBe("/settings");
    expect(target.searchParams.get("error")).toBe("Nieprawidłowe dane formularza.");
    expect(target.searchParams.get("next")).toBe("/dashboard");
    expect(await readToday()).toMatchObject({ kcalTarget: 2000, mealsPerDay: 4 });
  });

  it("answers 401 unauthorized when nobody is signed in", async () => {
    const response = await POST(
      routeContext({ request: formRequest("/api/preferences", { kcalTarget: "2000", mealsPerDay: "4" }) }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });
});
