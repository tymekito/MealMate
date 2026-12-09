import { log } from "@/lib/log";

/** One page of rows and the total number of rows the source holds (what the API's `count` reports). */
export interface RowPage<T> {
  rows: T[];
  total: number;
}

/** Rows asked for per request; the API may return fewer when its own `max_rows` is lower. */
const PAGE_SIZE = 1000;

/**
 * Reads every row of a source the API hands out in pages. The API silently cuts one response to its
 * `max_rows` (1000 by default), so a single query would drop the tail of a growing table without an error.
 *
 * The next page starts after the rows actually received, so a cap lower than `PAGE_SIZE` still reads
 * everything. Reading stops at the reported total. An empty page before that total ends the read with a
 * warning (the rows received so far are returned) instead of looping forever.
 *
 * `fetchPage(from, to)` asks for the rows `from..to` (inclusive) in a stable order and throws on failure;
 * its error is not caught here.
 */
export async function fetchAllPages<T>(
  source: string,
  fetchPage: (from: number, to: number) => Promise<RowPage<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  let total: number;
  do {
    const page = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    total = page.total;
    if (page.rows.length === 0) {
      if (rows.length < total) {
        log.warn("A page came back empty before the reported total", { source, received: rows.length, total });
      }
      break;
    }
    rows.push(...page.rows);
  } while (rows.length < total);
  return rows;
}
