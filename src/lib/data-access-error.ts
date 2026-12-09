// Single factory for data-layer failures. Replaces repeated `new Error(`...${error.message}`)` so the original
// error (PostgrestError, StorageError, ...) is kept as `cause` together with its code/details/hint/status.
// Pure module: duck-typed on purpose, no Supabase imports.

export interface DataAccessErrorOptions {
  cause?: unknown;
  code?: string;
  details?: string;
  hint?: string;
  status?: number;
}

export class DataAccessError extends Error {
  readonly code?: string;
  readonly details?: string;
  readonly hint?: string;
  readonly status?: number;

  constructor(message: string, options: DataAccessErrorOptions = {}) {
    super(message, "cause" in options ? { cause: options.cause } : undefined);
    this.name = "DataAccessError";
    if (options.code !== undefined) this.code = options.code;
    if (options.details !== undefined) this.details = options.details;
    if (options.hint !== undefined) this.hint = options.hint;
    if (options.status !== undefined) this.status = options.status;
  }
}

/** Anything with a `message`: a PostgrestError, a StorageError (`statusCode`) or a plain Error. */
export interface DataErrorSource {
  message: string;
  code?: unknown;
  details?: unknown;
  hint?: unknown;
  status?: unknown;
  statusCode?: unknown;
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/** Builds a DataAccessError reading `${message}: ${source.message}`, with `source` as its cause. */
export function dbError(message: string, source: DataErrorSource): DataAccessError {
  const options: DataAccessErrorOptions = { cause: source };

  // Storage errors carry `statusCode` instead of `code`.
  const code = asString(source.code) ?? asString(source.statusCode);
  const details = asString(source.details);
  const hint = asString(source.hint);
  const status = asNumber(source.status);

  if (code !== undefined) options.code = code;
  if (details !== undefined) options.details = details;
  if (hint !== undefined) options.hint = hint;
  if (status !== undefined) options.status = status;

  return new DataAccessError(`${message}: ${source.message}`, options);
}
