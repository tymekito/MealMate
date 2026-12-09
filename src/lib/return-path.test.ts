import { describe, expect, it } from "vitest";
import { settingsReturnPath } from "@/lib/return-path";

describe("settingsReturnPath", () => {
  it.each(["/dashboard", "/plan/2026-12-09", "/plan/2000-01-01", "/plan/2099-12-31"])("accepts %s as is", (path) => {
    expect(settingsReturnPath(path)).toBe(path);
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["an empty string", ""],
    ["a number", 42],
    ["an object", { path: "/dashboard" }],
    ["a protocol-relative URL", "//evil.com"],
    ["an absolute URL", "https://evil.com"],
    ["a backslash host", "/\\evil.com"],
    ["a dashboard path with a query", "/dashboard?x=1"],
    ["a dashboard path with a hash", "/dashboard#top"],
    ["a dashboard path with a trailing slash", "/dashboard/"],
    ["an upper-case path", "/DASHBOARD"],
    ["a leading space", " /dashboard"],
    ["a trailing space", "/dashboard "],
    ["a trailing newline", "/dashboard\n"],
    ["a newline after a plan date", "/plan/2026-12-09\n"],
    ["a newline inside the path", "/dashboard\n/evil"],
    ["a percent-encoded path", "/%64ashboard"],
    ["an impossible calendar day", "/plan/2026-02-30"],
    ["a year out of range", "/plan/1999-12-09"],
    ["a plan path with a subpath", "/plan/2026-12-09/add"],
    ["a plan path with a query", "/plan/2026-12-09?x=1"],
    ["a plan path without a date", "/plan/"],
    ["the settings page", "/settings"],
  ])("falls back to /dashboard for %s", (_label, value) => {
    expect(settingsReturnPath(value)).toBe("/dashboard");
  });
});
