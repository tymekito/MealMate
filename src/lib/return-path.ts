import { isPlanDate } from "@/lib/services/meal-plan";

const DEFAULT_RETURN_PATH = "/dashboard";
const PLAN_PATH_PATTERN = /^\/plan\/(\d{4}-\d{2}-\d{2})$/;

/**
 * Where the daily target form may send the member back to: exactly `/dashboard` or `/plan/<YYYY-MM-DD>` for a
 * real plan day. Anything else (missing, not a string, an external or malformed URL) falls back to `/dashboard`.
 * The whole string is matched as is: no trimming, decoding, query, hash or trailing slash.
 */
export function settingsReturnPath(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_RETURN_PATH;
  }
  if (value === DEFAULT_RETURN_PATH) {
    return value;
  }
  const match = PLAN_PATH_PATTERN.exec(value);
  return match !== null && isPlanDate(match[1]) ? value : DEFAULT_RETURN_PATH;
}
