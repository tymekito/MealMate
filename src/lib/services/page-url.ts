/*
 * Which addresses the assistant may fetch, and which addresses a member typed in a message.
 *
 * The same check runs before the first request and again for every redirect target (see
 * `page-fetch.ts`): the runtime already refuses non-public hosts, this is the defence in depth that
 * also gives the member a Polish reason. Pure functions, no I/O.
 */

const URL_MAX_LENGTH = 2000;

/** An IPv4 literal in the normalised form the `URL` parser produces (decimal and hex spellings become dotted). */
const IPV4_LITERAL = /^\d+(?:\.\d+){0,3}$/;

/** Trailing characters that belong to the sentence around a link, not to the link. */
const TRAILING_PUNCTUATION = new Set([".", ",", ";", ":", "!", "?", ")", "]", "}", ">", '"', "'"]);

/** `http(s)://…` or a bare `www.…`, up to whitespace or a bracket/quote that cannot be part of a typed link. */
const MEMBER_URL = /(?:https?:\/\/|(?<![\w./@-])www\.)[^\s<>"'`]+/gi;

/**
 * The Polish reason why `url` must not be fetched, or `null` when it may be: `http`/`https` only,
 * no credentials, default port only, a public-looking host name (a dot, no `localhost`, `.local`,
 * `.internal`, no IP literal in any spelling) and at most 2000 characters.
 */
export function checkFetchableUrl(url: URL): string | null {
  if (url.href.length > URL_MAX_LENGTH) {
    return "Adres jest za długi.";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "Obsługiwane są tylko adresy http i https.";
  }
  if (url.username !== "" || url.password !== "") {
    return "Adresy z loginem i hasłem nie są obsługiwane.";
  }
  // The parser drops the default port of the scheme, so an explicit 80 on http arrives as "".
  if (url.port !== "" && url.port !== "80" && url.port !== "443") {
    return "Adresy z niestandardowym portem nie są obsługiwane.";
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") || host.includes(":") || IPV4_LITERAL.test(host)) {
    return "Adresy IP nie są obsługiwane; podaj adres strony internetowej.";
  }
  if (
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return "Adresy lokalne i wewnętrzne nie są obsługiwane.";
  }
  return null;
}

function trimTrailingPunctuation(raw: string): string {
  let end = raw.length;
  while (end > 0 && TRAILING_PUNCTUATION.has(raw[end - 1])) {
    end -= 1;
  }
  return raw.slice(0, end);
}

/**
 * The addresses written in `text`, normalised with `URL.href`, without duplicates and in order of
 * appearance. Matches `http(s)://…` and `www.…` (given an `https://`); sentence punctuation after
 * a link is not part of it; spellings the `URL` parser rejects are skipped.
 */
export function extractMemberUrls(text: string): string[] {
  const urls = new Set<string>();
  for (const match of text.matchAll(MEMBER_URL)) {
    const raw = trimTrailingPunctuation(match[0]);
    const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      urls.add(new URL(candidate).href);
    } catch {
      // Not a valid address: skip it.
    }
  }
  return [...urls];
}
