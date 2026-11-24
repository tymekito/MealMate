import { randomInt } from "node:crypto";

const DAY_MS = 86_400_000;
const SPAN_DAYS = 3650;

/**
 * A plan date for one test's own data (MM-16): a random day from 2090-01-01 on, so it stays within the years the
 * plan routes accept (2000–2099) and is never today, which the dashboard and seed.spec.ts read. Random, not
 * clock-based: parallel workers start in the same second, and two specs on one day would see each other's meals
 * in the day's sum. Call it inside the test, not at import time.
 */
export function uniquePlanDate(): string {
  return new Date(Date.UTC(2090, 0, 1) + randomInt(SPAN_DAYS) * DAY_MS).toISOString().slice(0, 10);
}
