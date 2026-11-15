import { describe, expect, it } from "vitest";
import { assertLocalUrl, parseEnvLines } from "./env";

describe("assertLocalUrl", () => {
  it.each(["http://127.0.0.1:54321", "http://localhost:54321"])("accepts the local Supabase at %s", (url) => {
    expect(() => {
      assertLocalUrl(url);
    }).not.toThrow();
  });

  it.each([
    ["a hosted project", "https://abcdefghijklmnop.supabase.co"],
    ["a look-alike host that only starts with 127.0.0.1", "http://127.0.0.1.evil.com"],
    ["a look-alike host that only starts with localhost", "http://localhost.evil.com:54321"],
    ["a string that is not a URL", "127.0.0.1:54321"],
  ])("rejects %s", (_label, url) => {
    expect(() => {
      assertLocalUrl(url);
    }).toThrow(/refuse Supabase URL/);
  });
});

describe("parseEnvLines", () => {
  it("reads quoted and unquoted values and skips lines that are not KEY=value", () => {
    const output = [
      'API_URL="http://127.0.0.1:54321"',
      "ANON_KEY=abc.def.ghi",
      "WARN: something is deprecated",
      "",
    ].join("\r\n");

    expect(parseEnvLines(output)).toEqual({ API_URL: "http://127.0.0.1:54321", ANON_KEY: "abc.def.ghi" });
  });
});
