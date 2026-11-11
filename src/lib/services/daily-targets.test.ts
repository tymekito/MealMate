import { describe, expect, it } from "vitest";
import { dailyTargetInputSchema, mealsNoun, pickTargetForDate, todayInAppTimeZone } from "@/lib/services/daily-targets";
import type { DailyTarget } from "@/types";

const from10th: DailyTarget = { kcalTarget: 2000, mealsPerDay: 4, effectiveFrom: "2026-11-10" };
const from12th: DailyTarget = { kcalTarget: 1800, mealsPerDay: 3, effectiveFrom: "2026-11-12" };

describe("pickTargetForDate", () => {
  it("returns null when there are no targets", () => {
    expect(pickTargetForDate([], "2026-11-10")).toBeNull();
  });

  it("returns a single target from its first day on, and null before it", () => {
    expect(pickTargetForDate([from10th], "2026-11-10")).toEqual(from10th);
    expect(pickTargetForDate([from10th], "2026-11-15")).toEqual(from10th);
    expect(pickTargetForDate([from10th], "2026-11-09")).toBeNull();
  });

  it("keeps the earlier target for days before a change", () => {
    const targets = [from10th, from12th];

    expect(pickTargetForDate(targets, "2026-11-11")).toEqual(from10th);
    expect(pickTargetForDate(targets, "2026-11-12")).toEqual(from12th);
    expect(pickTargetForDate(targets, "2026-12-01")).toEqual(from12th);
  });

  it("does not depend on input order", () => {
    const unsorted = [from12th, from10th];

    expect(pickTargetForDate(unsorted, "2026-11-11")).toEqual(from10th);
    expect(pickTargetForDate(unsorted, "2026-11-12")).toEqual(from12th);
    expect(pickTargetForDate(unsorted, "2026-11-09")).toBeNull();
  });
});

describe("todayInAppTimeZone", () => {
  it("is already the next day in Poland after midnight CET", () => {
    expect(todayInAppTimeZone(new Date("2026-11-11T23:30:00Z"))).toBe("2026-11-12");
  });

  it("is already the next day in Poland after midnight CEST", () => {
    expect(todayInAppTimeZone(new Date("2026-07-01T22:30:00Z"))).toBe("2026-07-02");
  });

  it("matches the UTC date in the middle of the day", () => {
    expect(todayInAppTimeZone(new Date("2026-11-11T12:00:00Z"))).toBe("2026-11-11");
  });
});

describe("dailyTargetInputSchema", () => {
  function errorFor(input: Record<string, unknown>, field: "kcalTarget" | "mealsPerDay"): string | undefined {
    const result = dailyTargetInputSchema.safeParse({ kcalTarget: "2000", mealsPerDay: "4", ...input });
    expect(result.success).toBe(false);
    return result.error?.issues.find((issue) => issue.path[0] === field)?.message;
  }

  it("accepts the range boundaries", () => {
    expect(dailyTargetInputSchema.parse({ kcalTarget: 800, mealsPerDay: 1 })).toEqual({
      kcalTarget: 800,
      mealsPerDay: 1,
    });
    expect(dailyTargetInputSchema.parse({ kcalTarget: 6000, mealsPerDay: 8 })).toEqual({
      kcalTarget: 6000,
      mealsPerDay: 8,
    });
  });

  it("turns form strings into numbers", () => {
    expect(dailyTargetInputSchema.parse({ kcalTarget: "2000", mealsPerDay: "4" })).toEqual({
      kcalTarget: 2000,
      mealsPerDay: 4,
    });
  });

  it("rejects kcal targets out of range", () => {
    expect(errorFor({ kcalTarget: "799" }, "kcalTarget")).toBe("Dzienny cel kalorii musi wynosić od 800 do 6000 kcal.");
    expect(errorFor({ kcalTarget: "6001" }, "kcalTarget")).toBe(
      "Dzienny cel kalorii musi wynosić od 800 do 6000 kcal.",
    );
  });

  it("rejects meals per day out of range", () => {
    expect(errorFor({ mealsPerDay: "0" }, "mealsPerDay")).toBe("Liczba posiłków musi wynosić od 1 do 8.");
    expect(errorFor({ mealsPerDay: "9" }, "mealsPerDay")).toBe("Liczba posiłków musi wynosić od 1 do 8.");
  });

  it("rejects non-integers", () => {
    expect(errorFor({ kcalTarget: "2000.5" }, "kcalTarget")).toBe("Dzienny cel kalorii musi być liczbą całkowitą.");
    expect(errorFor({ mealsPerDay: "2.5" }, "mealsPerDay")).toBe("Liczba posiłków musi być liczbą całkowitą.");
  });

  it("rejects empty fields", () => {
    expect(errorFor({ kcalTarget: "" }, "kcalTarget")).toBe("Podaj dzienny cel kalorii.");
    expect(errorFor({ mealsPerDay: "  " }, "mealsPerDay")).toBe("Podaj liczbę posiłków.");
  });

  it("rejects text", () => {
    expect(errorFor({ kcalTarget: "dużo" }, "kcalTarget")).toBe("Dzienny cel kalorii musi być liczbą.");
    expect(errorFor({ mealsPerDay: "trzy" }, "mealsPerDay")).toBe("Liczba posiłków musi być liczbą.");
  });
});

describe("mealsNoun", () => {
  it("uses the singular for one meal", () => {
    expect(mealsNoun(1)).toBe("posiłek");
  });

  it("uses the paucal form for 2–4 meals", () => {
    expect(mealsNoun(2)).toBe("posiłki");
    expect(mealsNoun(3)).toBe("posiłki");
    expect(mealsNoun(4)).toBe("posiłki");
  });

  it("uses the genitive plural for 5–8 meals", () => {
    expect(mealsNoun(5)).toBe("posiłków");
    expect(mealsNoun(8)).toBe("posiłków");
  });

  it("uses the genitive plural for 12–14 and the paucal form for 22–24", () => {
    expect(mealsNoun(12)).toBe("posiłków");
    expect(mealsNoun(14)).toBe("posiłków");
    expect(mealsNoun(22)).toBe("posiłki");
  });
});
