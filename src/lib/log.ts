// Structured logger: one JSON line per call, request context attached, errors serialised without losing their
// cause chain. The only file where raw `console` is allowed. Pure module (no `astro:*`, no `locals`).
//
// Privacy: log identifiers, counts and code names only - never form values, recipe text, e-mail addresses or
// payloads. As a safety net, call-site field keys that look sensitive are masked (see SENSITIVE_KEY).
import { getRequestContext } from "@/lib/request-context";

type Level = "debug" | "info" | "warn" | "error";

export type LogFields = Record<string, unknown> & { error?: unknown };

const MAX_CAUSE_DEPTH = 5;
const MAX_FIELD_DEPTH = 5;
const MAX_STRING_LENGTH = 2000;
const REDACTED = "[redacted]";

// Matches the end of the normalised key (lower case, no `_`/`-`), so `accessToken` and `user_email` are masked
// while counters such as `inputTokens` or `tokenCount` are not.
const SENSITIVE_KEY = /(password|passwd|secret|authorization|cookies?|apikey|emails?|token)$/;

function truncate(value: string): string {
  return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}...[truncated]` : value;
}

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key.toLowerCase().replace(/[_-]/g, ""));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function safeString(value: unknown): string {
  try {
    return truncate(String(value));
  } catch {
    return "[unprintable]";
  }
}

function safeJson(value: unknown): string {
  try {
    const json = JSON.stringify(value, (_key, inner: unknown) =>
      typeof inner === "bigint" ? inner.toString() : inner,
    );
    return truncate(json);
  } catch {
    return "[unserializable]";
  }
}

// Error-like: a real Error, or a plain object with a string `message` (older Postgrest errors are plain objects).
function isErrorLike(value: unknown): value is Record<string, unknown> & { message: string } {
  return value instanceof Error || (isRecord(value) && typeof value.message === "string");
}

function readProp(source: Record<string, unknown>, key: string): unknown {
  try {
    return source[key];
  } catch {
    return undefined;
  }
}

function serializeInner(error: unknown, depth: number, seen: WeakSet<object>): Record<string, unknown> {
  if (depth > MAX_CAUSE_DEPTH) {
    return { message: "[cause chain truncated]" };
  }
  if (!isRecord(error)) {
    return { message: typeof error === "string" ? truncate(error) : safeString(error) };
  }
  if (seen.has(error)) {
    return { message: "[circular]" };
  }
  seen.add(error);

  if (!isErrorLike(error)) {
    return { message: safeJson(error) };
  }

  // Own properties of an Error are non-enumerable, so they are copied one by one.
  const out: Record<string, unknown> = {
    name: truncate(safeString(readProp(error, "name") ?? "Error")),
    message: truncate(safeString(error.message)),
  };
  const stack = readProp(error, "stack");
  if (typeof stack === "string") out.stack = truncate(stack);

  for (const key of ["code", "details", "hint"] as const) {
    const value = readProp(error, key);
    if (typeof value === "string") out[key] = truncate(value);
    else if (typeof value === "number") out[key] = value;
  }
  for (const key of ["status", "statusCode"] as const) {
    const value = readProp(error, key);
    if (typeof value === "number" || typeof value === "string") out[key] = value;
  }

  const cause = readProp(error, "cause");
  if (cause !== undefined && cause !== null) {
    out.cause = serializeInner(cause, depth + 1, seen);
  }
  return out;
}

/** Turns any thrown value into a JSON-safe object: name, message, stack, code fields and the `cause` chain. Never throws. */
export function serializeError(error: unknown): Record<string, unknown> {
  try {
    return serializeInner(error, 0, new WeakSet());
  } catch {
    return { message: "[error could not be serialised]" };
  }
}

function sanitize(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === "bigint") return value.toString();
  if (!isRecord(value)) return value;
  if (value instanceof Error) return serializeError(value);
  if (seen.has(value)) return "[circular]";
  if (depth >= MAX_FIELD_DEPTH) return "[max depth]";

  if (Array.isArray(value)) {
    seen.add(value);
    const items = (value as unknown[]).map((item) => sanitize(item, depth + 1, seen));
    seen.delete(value);
    return items;
  }
  if (!isPlainObject(value)) return value;

  seen.add(value);
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (key === "__proto__") continue;
    out[key] = isSensitiveKey(key) ? REDACTED : sanitize(inner, depth + 1, seen);
  }
  seen.delete(value);
  return out;
}

function buildRecord(level: Level, message: string, fields: LogFields | undefined): Record<string, unknown> {
  const record: Record<string, unknown> = { level, message };

  const ctx = getRequestContext();
  if (ctx) {
    record.requestId = ctx.requestId;
    record.method = ctx.method;
    record.route = ctx.route;
    if (ctx.userId !== undefined) record.userId = ctx.userId;
  }

  if (fields) {
    const seen = new WeakSet<object>();
    for (const [key, value] of Object.entries(fields)) {
      // Call-site fields can neither overwrite level/message/context nor be unwrapped as the error.
      if (key === "error" || key === "__proto__" || key in record) continue;
      record[key] = isSensitiveKey(key) ? REDACTED : sanitize(value, 0, seen);
    }
    if (fields.error !== undefined) {
      record.error = serializeError(fields.error);
    }
  }
  return record;
}

function emit(level: Level, message: string, fields: LogFields | undefined): void {
  let line: string;
  try {
    line = JSON.stringify(buildRecord(level, message, fields));
  } catch {
    // A field that cannot be serialised must never break the caller: fall back to a minimal line.
    line = JSON.stringify({ level, message: safeString(message), logError: "log fields could not be serialised" });
  }

  /* eslint-disable no-console -- this module is the single place allowed to write to the console */
  switch (level) {
    case "debug":
      console.debug(line);
      break;
    case "info":
      console.info(line);
      break;
    case "warn":
      console.warn(line);
      break;
    case "error":
      console.error(line);
      break;
  }
  /* eslint-enable no-console */
}

export const log = {
  debug: (message: string, fields?: LogFields) => {
    emit("debug", message, fields);
  },
  info: (message: string, fields?: LogFields) => {
    emit("info", message, fields);
  },
  warn: (message: string, fields?: LogFields) => {
    emit("warn", message, fields);
  },
  error: (message: string, fields?: LogFields) => {
    emit("error", message, fields);
  },
};
