import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { dbError } from "@/lib/data-access-error";
import { log, serializeError } from "@/lib/log";
import { runWithRequestContext, setRequestUserId } from "@/lib/request-context";

type Spies = Record<"debug" | "info" | "warn" | "error", MockInstance<(...args: unknown[]) => void>>;

let spies: Spies;

beforeEach(() => {
  spies = {
    debug: vi.spyOn(console, "debug").mockImplementation(() => undefined),
    info: vi.spyOn(console, "info").mockImplementation(() => undefined),
    warn: vi.spyOn(console, "warn").mockImplementation(() => undefined),
    error: vi.spyOn(console, "error").mockImplementation(() => undefined),
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

function lastLine(spy: Spies[keyof Spies]): Record<string, unknown> {
  const line = spy.mock.calls.at(-1)?.[0];
  expect(typeof line).toBe("string");
  return JSON.parse(line as string) as Record<string, unknown>;
}

describe("log output", () => {
  it("emits exactly one JSON line with level and message", () => {
    log.info("hello", { count: 3 });

    expect(spies.info).toHaveBeenCalledTimes(1);
    expect(lastLine(spies.info)).toEqual({ level: "info", message: "hello", count: 3 });
  });

  it.each(["debug", "info", "warn", "error"] as const)("maps %s to console.%s only", (level) => {
    log[level]("m");

    for (const [name, spy] of Object.entries(spies)) {
      expect(spy).toHaveBeenCalledTimes(name === level ? 1 : 0);
    }
    expect(lastLine(spies[level]).level).toBe(level);
  });

  it("works without fields and without a request context", () => {
    log.warn("plain");

    expect(lastLine(spies.warn)).toEqual({ level: "warn", message: "plain" });
  });

  it("keeps the order level, message, context, fields, error", () => {
    runWithRequestContext({ requestId: "r1", method: "GET", route: "/x" }, () => {
      log.error("failed", { step: "load", error: new Error("boom") });
    });

    expect(Object.keys(lastLine(spies.error))).toEqual([
      "level",
      "message",
      "requestId",
      "method",
      "route",
      "step",
      "error",
    ]);
  });

  it("does not let fields overwrite level, message or context", () => {
    runWithRequestContext({ requestId: "r1", method: "GET", route: "/x" }, () => {
      log.info("real", { level: "error", message: "fake", requestId: "spoofed" });
    });

    expect(lastLine(spies.info)).toMatchObject({ level: "info", message: "real", requestId: "r1" });
  });
});

describe("log request context", () => {
  it("merges the request context, including a later userId", () => {
    runWithRequestContext({ requestId: "r1", method: "POST", route: "/api/x" }, () => {
      log.info("before");
      setRequestUserId("u1");
      log.info("after", { extra: true });
    });

    expect(spies.info.mock.calls.map(([line]) => JSON.parse(line as string) as unknown)).toEqual([
      { level: "info", message: "before", requestId: "r1", method: "POST", route: "/api/x" },
      { level: "info", message: "after", requestId: "r1", method: "POST", route: "/api/x", userId: "u1", extra: true },
    ]);
  });

  it("keeps the context across await", async () => {
    await runWithRequestContext({ requestId: "r2", method: "GET", route: "/" }, async () => {
      await Promise.resolve();
      log.info("later");
    });

    expect(lastLine(spies.info).requestId).toBe("r2");
  });
});

describe("serializeError", () => {
  it("serialises a plain Error with name, message and stack", () => {
    const result = serializeError(new TypeError("bad"));

    expect(result).toMatchObject({ name: "TypeError", message: "bad" });
    expect(result.stack).toEqual(expect.any(String));
  });

  it("serialises a DataAccessError with its code fields and cause", () => {
    const source = { message: "dup", code: "23505", details: "d", hint: "h" };

    const result = serializeError(dbError("Failed to save", source));

    expect(result).toMatchObject({
      name: "DataAccessError",
      message: "Failed to save: dup",
      code: "23505",
      details: "d",
      hint: "h",
      cause: { message: "dup", code: "23505", details: "d", hint: "h" },
    });
  });

  it("serialises a PostgrestError-like Error subclass", () => {
    class PostgrestError extends Error {
      details = "Key exists";
      hint = "";
      code = "23505";
    }

    expect(serializeError(new PostgrestError("duplicate"))).toMatchObject({
      name: "Error",
      message: "duplicate",
      code: "23505",
      details: "Key exists",
      hint: "",
    });
  });

  it("serialises a plain-object Postgrest error", () => {
    expect(serializeError({ message: "nope", code: "42P01", details: null, hint: null })).toEqual({
      name: "Error",
      message: "nope",
      code: "42P01",
    });
  });

  it("serialises a StorageError-like error with status and statusCode", () => {
    class StorageError extends Error {
      status = 404;
      statusCode = "404";
    }

    expect(serializeError(new StorageError("Object not found"))).toMatchObject({
      message: "Object not found",
      status: 404,
      statusCode: "404",
    });
  });

  it("serialises non-error values", () => {
    expect(serializeError("just text")).toEqual({ message: "just text" });
    expect(serializeError(42)).toEqual({ message: "42" });
    expect(serializeError(undefined)).toEqual({ message: "undefined" });
    expect(serializeError(null)).toEqual({ message: "null" });
    expect(serializeError({ a: 1 })).toEqual({ message: '{"a":1}' });
  });

  it("follows the cause chain", () => {
    const error = new Error("outer", { cause: new Error("middle", { cause: new Error("inner") }) });

    expect(serializeError(error)).toMatchObject({
      message: "outer",
      cause: { message: "middle", cause: { message: "inner" } },
    });
  });

  it("stops at a cycle", () => {
    const a = new Error("a");
    const b = new Error("b", { cause: a });
    a.cause = b;

    expect(serializeError(a)).toMatchObject({
      message: "a",
      cause: { message: "b", cause: { message: "[circular]" } },
    });
  });

  it("limits the depth of a long chain", () => {
    let error = new Error("e0");
    for (let i = 1; i < 30; i += 1) error = new Error(`e${i}`, { cause: error });

    let depth = 0;
    let node = serializeError(error);
    while (node.cause !== undefined) {
      node = node.cause as Record<string, unknown>;
      depth += 1;
    }

    expect(depth).toBeLessThan(10);
    expect(node.message).toBe("[cause chain truncated]");
  });

  it("truncates a very long stack, details and message", () => {
    const error = Object.assign(new Error("m".repeat(10_000)), { details: "d".repeat(10_000) });
    error.stack = "s".repeat(10_000);

    const result = serializeError(error);

    for (const key of ["message", "stack", "details"]) {
      expect((result[key] as string).length).toBeLessThan(2100);
    }
  });

  it("never throws on hostile input", () => {
    const hostile = {
      get message(): string {
        throw new Error("getter");
      },
    };
    const toStringThrows = {
      toString: () => {
        throw new Error("nope");
      },
    };

    expect(() => serializeError(hostile)).not.toThrow();
    expect(() => serializeError(toStringThrows)).not.toThrow();
    expect(() => serializeError(Symbol("s"))).not.toThrow();
    expect(() => serializeError(10n)).not.toThrow();
  });
});

describe("log robustness and masking", () => {
  it("serialises the error field with the cause chain", () => {
    log.error("load failed", { error: dbError("Failed to load recipes", { message: "reset", code: "08006" }) });

    expect(lastLine(spies.error).error).toMatchObject({
      name: "DataAccessError",
      code: "08006",
      cause: { message: "reset" },
    });
  });

  it("masks sensitive keys case-insensitively, also nested", () => {
    log.info("x", {
      password: "p",
      Authorization: "Bearer abc",
      accessToken: "t",
      user_email: "a@b.pl",
      Cookie: "c",
      apiKey: "k",
      nested: { refresh_token: "r", ok: 1, list: [{ email: "e" }] },
      inputTokens: 12,
    });

    expect(lastLine(spies.info)).toEqual({
      level: "info",
      message: "x",
      password: "[redacted]",
      Authorization: "[redacted]",
      accessToken: "[redacted]",
      user_email: "[redacted]",
      Cookie: "[redacted]",
      apiKey: "[redacted]",
      nested: { refresh_token: "[redacted]", ok: 1, list: [{ email: "[redacted]" }] },
      inputTokens: 12,
    });
  });

  it("survives a circular field", () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;

    expect(() => {
      log.info("cyclic", { circular });
    }).not.toThrow();
    expect(lastLine(spies.info)).toMatchObject({ message: "cyclic", circular: { a: 1, self: "[circular]" } });
  });

  it("survives BigInt fields", () => {
    log.info("big", { n: 10n });

    expect(lastLine(spies.info)).toMatchObject({ message: "big", n: "10" });
  });

  it("falls back to a minimal line for an unserialisable field", () => {
    const bad = {
      toJSON: () => {
        throw new Error("no json");
      },
    };

    expect(() => {
      log.warn("weird", { bad });
    }).not.toThrow();
    expect(spies.warn).toHaveBeenCalledTimes(1);
    expect(lastLine(spies.warn)).toMatchObject({ level: "warn", message: "weird" });
  });

  it("keeps the context and the serialised error when a field cannot be serialised", () => {
    const bad = {
      toJSON: () => {
        throw new Error("no json");
      },
    };

    runWithRequestContext({ requestId: "r9", method: "GET", route: "/x" }, () => {
      log.error("weird", { bad, error: dbError("Failed to load", { message: "reset", code: "08006" }) });
    });

    expect(lastLine(spies.error)).toMatchObject({
      level: "error",
      message: "weird",
      requestId: "r9",
      route: "/x",
      logError: expect.any(String) as string,
      error: { name: "DataAccessError", code: "08006", cause: { message: "reset", code: "08006" } },
    });
    expect(lastLine(spies.error)).not.toHaveProperty("bad");
  });
});

describe("log value scrubbing", () => {
  const errorLine = (source: { message: string; code: string; details?: string }) => {
    log.error("failed", { error: dbError("Failed to save recipe", source) });
    return JSON.stringify(lastLine(spies.error));
  };

  it("removes row values from a unique violation but keeps the column and the code", () => {
    const line = errorLine({
      message: 'duplicate key value violates unique constraint "recipes_name_key"',
      code: "23505",
      details: "Key (name)=(Pierogi ruskie) already exists.",
    });

    expect(line).not.toContain("Pierogi");
    expect(line).toContain("Key (name)=(…) already exists.");
    expect(line).toContain("recipes_name_key");
    expect(line).toContain("23505");
  });

  it("removes values from a foreign key violation with several columns", () => {
    const line = errorLine({
      message: "insert violates foreign key constraint",
      code: "23503",
      details: 'Key (recipe_id, user_id)=(11111111-1111, secret-user) is not present in table "recipes".',
    });

    expect(line).not.toContain("secret-user");
    expect(line).toContain("(recipe_id, user_id)=(…)");
  });

  it("removes the failing row of a not-null violation", () => {
    const line = errorLine({
      message: 'null value in column "name" violates not-null constraint',
      code: "23502",
      details: "Failing row contains (abc-123, Tajny przepis, null).",
    });

    expect(line).not.toContain("Tajny przepis");
    expect(line).toContain("Failing row contains (…)");
  });

  it("removes the rejected input from a type error in the message, the cause and the stack", () => {
    const error = dbError("Failed to load daily target", {
      message: 'invalid input syntax for type date: "moja-prywatna-wartosc"',
      code: "22007",
    });
    log.error("failed", { error });
    const line = JSON.stringify(lastLine(spies.error));

    expect(line).not.toContain("moja-prywatna-wartosc");
    expect(line).toContain('invalid input syntax for type date: \\"…\\"');
    expect(line).toContain("22007");
  });

  it("leaves the error object itself, and so the message shown to users, unchanged", () => {
    const error = dbError("Failed to load daily target", {
      message: 'invalid input syntax for type date: "x"',
      code: "22007",
    });
    log.error("failed", { error });

    expect(error.message).toBe('Failed to load daily target: invalid input syntax for type date: "x"');
  });

  it("does not copy arbitrary properties of an error (headers, request body)", () => {
    const error = Object.assign(new Error("upstream failed"), {
      headers: { authorization: "Bearer abc" },
      body: { prompt: "tajny przepis" },
      config: { apiKey: "k" },
    });

    const line = JSON.stringify(serializeError(error));

    expect(line).not.toContain("Bearer");
    expect(line).not.toContain("tajny przepis");
    expect(line).not.toContain("apiKey");
  });
});

describe("log masking of keys and objects", () => {
  it("masks keys that end in key, token, session, jwt, credentials, in singular and plural forms", () => {
    log.info("x", {
      secretKey: "a",
      SUPABASE_KEY: "b",
      serviceRoleKey: "c",
      emailAddress: "d",
      jwt: "e",
      bearer: "f",
      session: "g",
      sessionId: "h",
      credentials: "i",
      passwords: "j",
      secrets: "k",
      recipeId: "ok",
      inputTokens: 12,
      tokenCount: 3,
    });

    const line = lastLine(spies.info);
    for (const key of [
      "secretKey",
      "SUPABASE_KEY",
      "serviceRoleKey",
      "emailAddress",
      "jwt",
      "bearer",
      "session",
      "sessionId",
      "credentials",
      "passwords",
      "secrets",
    ]) {
      expect(line[key]).toBe("[redacted]");
    }
    expect(line).toMatchObject({ recipeId: "ok", inputTokens: 12, tokenCount: 3 });
  });

  it("does not walk class instances, so their contents cannot leak", () => {
    class Holder {
      userEmail = "a@b.pl";
      note = "tajna notatka";
    }

    log.info("x", {
      holder: new Holder(),
      meta: new Headers({ "x-note": "tajne" }),
      pairs: new Map([["a", "tajne"]]),
    });

    const line = lastLine(spies.info);
    expect(line).toMatchObject({ holder: "[object Holder]", meta: "[object Headers]", pairs: "[object Map]" });
    expect(JSON.stringify(line)).not.toMatch(/tajn|a@b\.pl/);
  });

  it("logs a Date as an ISO string", () => {
    log.info("x", { day: new Date("2026-12-09T10:00:00.000Z") });

    expect(lastLine(spies.info).day).toBe("2026-12-09T10:00:00.000Z");
  });
});

describe("log size limits", () => {
  it("caps a long array and a long string field", () => {
    log.info("x", { ids: Array.from({ length: 1000 }, (_, i) => i), text: "t".repeat(10_000) });

    const line = lastLine(spies.info);
    const ids = line.ids as unknown[];
    expect(ids).toHaveLength(51);
    expect(ids.at(-1)).toBe("[+950 more]");
    expect((line.text as string).length).toBeLessThan(2100);
  });

  it("caps an object with many keys", () => {
    const wide = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, i]));

    log.info("x", { wide });

    const keys = Object.keys(lastLine(spies.info).wide as Record<string, unknown>);
    expect(keys).toHaveLength(51);
    expect(keys.at(-1)).toBe("[truncated]");
  });

  it("bounds the work for a wide, deep structure", () => {
    const level = (depth: number): unknown =>
      depth === 0 ? "leaf" : Array.from({ length: 50 }, () => level(depth - 1));

    log.info("x", { big: level(4) });

    // 50^4 leaves would be megabytes; the node budget keeps the line small and says that it cut the rest.
    const line = spies.info.mock.calls.at(-1)?.[0] as string;
    expect(line.length).toBeLessThan(20_000);
    expect(line).toContain("[truncated]");
  });

  it("truncates a very long message", () => {
    log.info("m".repeat(10_000));

    expect((lastLine(spies.info).message as string).length).toBeLessThan(2100);
  });
});
