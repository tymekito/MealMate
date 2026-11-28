import { checkFetchableUrl } from "@/lib/services/page-url";

/*
 * Fetching a web page for the assistant with an upper bound on time, size and redirects, so the CPU
 * and memory cost of one link is capped. Every address (the first one and each redirect target)
 * goes through `checkFetchableUrl`; redirects are followed by hand because the built-in following
 * would not let us check the target. Errors are `PageFetchError`s with a Polish message that is fine
 * to show the member and to hand to the model.
 */

export const PAGE_FETCH_TIMEOUT_MS = 8000;
export const PAGE_FETCH_MAX_BYTES = 600_000;
export const PAGE_FETCH_MAX_REDIRECTS = 3;

/** Neutral on purpose: no member data, no contact details. */
const USER_AGENT = "Mozilla/5.0 (compatible; MealMateBot/1.0)";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const HTML_TYPES = new Set(["text/html", "application/xhtml+xml"]);

export interface FetchedPage {
  /** The address the HTML came from (after redirects). */
  url: string;
  html: string;
  /** The body was longer than `maxBytes` and the rest was dropped. */
  truncated: boolean;
}

export interface FetchPageOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
}

export class PageFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PageFetchError";
  }
}

function parseUrl(raw: string): URL {
  try {
    return new URL(raw);
  } catch {
    throw new PageFetchError("Nieprawidłowy adres.");
  }
}

function assertFetchable(url: URL): void {
  const reason = checkFetchableUrl(url);
  if (reason !== null) {
    throw new PageFetchError(reason);
  }
}

function isTimeout(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) {
    return true;
  }
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

function statusMessage(status: number): string {
  if (status === 401 || status === 403) {
    return `Strona zwróciła błąd ${String(status)} (może blokować roboty albo wymagać logowania).`;
  }
  if (status === 404) {
    return "Strona zwróciła błąd 404 (nie znaleziono strony).";
  }
  return `Strona zwróciła błąd ${String(status)}.`;
}

function mediaType(contentType: string | null): string {
  return (contentType ?? "").split(";")[0].trim().toLowerCase();
}

/** A `TextDecoder` for the `charset` of the content type; UTF-8 when it is missing or unknown. */
function decoderFor(contentType: string | null): TextDecoder {
  const charset = /charset\s*=\s*["']?([^\s;"']+)/i.exec(contentType ?? "")?.[1];
  if (charset !== undefined) {
    try {
      return new TextDecoder(charset);
    } catch {
      // Unknown label: fall through to UTF-8.
    }
  }
  return new TextDecoder("utf-8");
}

/** One read of the body that also rejects when the deadline passes, whether or not the stream honours the signal. */
function readOrAbort(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      reject(new DOMException("The deadline passed.", "TimeoutError"));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    void reader
      .read()
      .then(resolve, reject)
      .finally(() => {
        signal.removeEventListener("abort", onAbort);
      });
  });
}

/** Reads the body as a stream up to `maxBytes`; the rest is dropped and the result marked truncated. */
async function readBody(
  response: Response,
  maxBytes: number,
  decoder: TextDecoder,
  signal: AbortSignal,
): Promise<{ html: string; truncated: boolean }> {
  if (response.body === null) {
    return { html: "", truncated: false };
  }

  const reader = response.body.getReader();
  let html = "";
  let received = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await readOrAbort(reader, signal);
      if (done) {
        break;
      }
      const room = maxBytes - received;
      if (value.byteLength > room) {
        html += decoder.decode(value.subarray(0, room), { stream: true });
        truncated = true;
        break;
      }
      received += value.byteLength;
      html += decoder.decode(value, { stream: true });
    }
    html += decoder.decode();
  } finally {
    // Stops the download when we quit early; nothing useful to do if cancelling fails.
    await reader.cancel().catch(() => undefined);
  }
  return { html, truncated };
}

/**
 * Downloads the HTML page at `rawUrl`. Throws a `PageFetchError` for an address that must not be
 * fetched (also as a redirect target), too many redirects, a non-2xx status, a response that is not
 * HTML, a timeout and a network failure.
 */
export async function fetchPage(rawUrl: string, options: FetchPageOptions = {}): Promise<FetchedPage> {
  const fetchFn = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? PAGE_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? PAGE_FETCH_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? PAGE_FETCH_MAX_REDIRECTS;

  let current = parseUrl(rawUrl);
  assertFetchable(current);

  // One deadline for the whole operation: connecting, every redirect and reading the body.
  const signal = AbortSignal.timeout(timeoutMs);

  for (let redirects = 0; ; redirects += 1) {
    try {
      const response = await fetchFn(current.href, {
        redirect: "manual",
        signal,
        headers: { Accept: "text/html", "Accept-Language": "pl,en;q=0.8", "User-Agent": USER_AGENT },
      });

      const location = response.headers.get("location");
      if (REDIRECT_STATUSES.has(response.status) && location !== null) {
        await response.body?.cancel().catch(() => undefined);
        if (redirects >= maxRedirects) {
          throw new PageFetchError("Strona przekierowuje zbyt wiele razy.");
        }
        let next: URL;
        try {
          next = new URL(location, current);
        } catch {
          throw new PageFetchError("Strona przekierowuje na nieprawidłowy adres.");
        }
        assertFetchable(next);
        current = next;
        continue;
      }

      if (response.status < 200 || response.status > 299) {
        await response.body?.cancel().catch(() => undefined);
        throw new PageFetchError(statusMessage(response.status));
      }

      const contentType = response.headers.get("content-type");
      if (!HTML_TYPES.has(mediaType(contentType))) {
        await response.body?.cancel().catch(() => undefined);
        throw new PageFetchError("To nie jest strona internetowa (odpowiedź nie jest dokumentem HTML).");
      }

      const { html, truncated } = await readBody(response, maxBytes, decoderFor(contentType), signal);
      return { url: current.href, html, truncated };
    } catch (error) {
      if (error instanceof PageFetchError) {
        throw error;
      }
      if (isTimeout(error, signal)) {
        throw new PageFetchError("Strona nie odpowiedziała na czas.");
      }
      throw new PageFetchError("Nie udało się połączyć ze stroną.");
    }
  }
}
