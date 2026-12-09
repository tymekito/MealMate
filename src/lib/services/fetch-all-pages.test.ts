import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAllPages } from "@/lib/services/fetch-all-pages";

/** A source with `rowCount` rows whose API returns at most `cap` rows per request, like `max_rows`. */
function source(rowCount: number, cap: number) {
  const all = Array.from({ length: rowCount }, (_, index) => index);
  const fetchPage = vi.fn((from: number, to: number) =>
    Promise.resolve({ rows: all.slice(from, Math.min(to + 1, from + cap)), total: rowCount }),
  );
  return { all, fetchPage };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchAllPages", () => {
  it("reads a small source in one request", async () => {
    const { all, fetchPage } = source(5, 1000);

    expect(await fetchAllPages("things", fetchPage)).toEqual(all);
    expect(fetchPage).toHaveBeenCalledOnce();
    expect(fetchPage).toHaveBeenCalledWith(0, 999);
  });

  it("reads every row past the API's cap, in order and without duplicates", async () => {
    const { all, fetchPage } = source(2500, 1000);

    expect(await fetchAllPages("things", fetchPage)).toEqual(all);
    expect(fetchPage.mock.calls).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ]);
  });

  it("starts the next page after the rows actually received when the cap is below the page size", async () => {
    const { all, fetchPage } = source(250, 100);

    expect(await fetchAllPages("things", fetchPage)).toEqual(all);
    expect(fetchPage.mock.calls.map(([from]) => from)).toEqual([0, 100, 200]);
  });

  it("reads an empty source with one request and no warning", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { fetchPage } = source(0, 1000);

    expect(await fetchAllPages("things", fetchPage)).toEqual([]);
    expect(fetchPage).toHaveBeenCalledOnce();
    expect(warned).not.toHaveBeenCalled();
  });

  it("stops with a warning, and returns what it has, when a page is empty before the total", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fetchPage = vi
      .fn<(from: number, to: number) => Promise<{ rows: number[]; total: number }>>()
      .mockResolvedValueOnce({ rows: [1, 2], total: 5 })
      .mockResolvedValueOnce({ rows: [], total: 5 });

    expect(await fetchAllPages("things", fetchPage)).toEqual([1, 2]);
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(warned).toHaveBeenCalledOnce();
    expect(String(warned.mock.calls[0]?.[0])).toContain("A page came back empty before the reported total");
    expect(String(warned.mock.calls[0]?.[0])).toContain("things");
  });

  it("lets a failing page through unchanged, for the caller to wrap with its cause", async () => {
    const failure = new Error("db down");
    const fetchPage = vi.fn().mockRejectedValue(failure);

    await expect(fetchAllPages("things", fetchPage)).rejects.toBe(failure);
  });
});
