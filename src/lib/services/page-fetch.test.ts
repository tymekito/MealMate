import { describe, expect, it, vi } from "vitest";
import { fetchPage, PageFetchError } from "@/lib/services/page-fetch";

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

const HTML = { "content-type": "text/html; charset=utf-8" };

function page(body: BodyInit, headers: Record<string, string> = HTML, status = 200): Response {
  return new Response(body, { status, headers });
}

function redirect(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

/** A `fetch` that answers each call with the next response. */
function sequence(...responses: Response[]): FetchMock {
  const mock: FetchMock = vi.fn<typeof fetch>();
  for (const response of responses) {
    mock.mockResolvedValueOnce(response);
  }
  return mock;
}

async function failureOf(promise: Promise<unknown>): Promise<PageFetchError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(PageFetchError);
    return error as PageFetchError;
  }
  throw new Error("expected fetchPage to fail");
}

describe("fetchPage", () => {
  it("returns the HTML of a valid page", async () => {
    const fetchMock = sequence(page("<html><body>Owsianka</body></html>"));

    const result = await fetchPage("https://www.example.pl/przepis", { fetch: fetchMock });

    expect(result).toEqual({
      url: "https://www.example.pl/przepis",
      html: "<html><body>Owsianka</body></html>",
      truncated: false,
    });
  });

  it("accepts application/xhtml+xml", async () => {
    const fetchMock = sequence(page("<html/>", { "content-type": "application/xhtml+xml" }));

    await expect(fetchPage("https://example.pl/", { fetch: fetchMock })).resolves.toMatchObject({ html: "<html/>" });
  });

  it("sends neutral headers, a manual redirect mode and a deadline", async () => {
    const fetchMock = sequence(page("ok"));

    await fetchPage("https://example.pl/", { fetch: fetchMock });

    const [target, init] = fetchMock.mock.calls[0];
    expect(target).toBe("https://example.pl/");
    expect(init?.redirect).toBe("manual");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const headers = new Headers(init?.headers);
    expect(headers.get("accept")).toBe("text/html");
    expect(headers.get("accept-language")).toBe("pl,en;q=0.8");
    expect(headers.get("user-agent")).toMatch(/^Mozilla\/5\.0 \(compatible; MealMateBot\/\d/);
    expect([...headers.keys()].sort()).toEqual(["accept", "accept-language", "user-agent"]);
    expect(init?.credentials).toBeUndefined();
  });

  describe("address check", () => {
    it.each(["http://localhost", "http://192.168.0.1/x", "http://user:pass@example.pl", "ftp://example.pl/x"])(
      "rejects %s without calling fetch",
      async (address) => {
        const fetchMock = sequence();

        await failureOf(fetchPage(address, { fetch: fetchMock }));

        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it("rejects text that is not an address", async () => {
      const fetchMock = sequence();

      const error = await failureOf(fetchPage("to nie adres", { fetch: fetchMock }));

      expect(error.message).toBe("Nieprawidłowy adres.");
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("redirects", () => {
    it("follows several redirects to a valid address, resolving relative targets", async () => {
      const fetchMock = sequence(
        redirect("https://www.example.pl/przepis", 301),
        redirect("/nowy/przepis", 308),
        redirect("final", 302),
        page("<html>koniec</html>"),
      );

      const result = await fetchPage("https://example.pl/stary", { fetch: fetchMock });

      expect(result.url).toBe("https://www.example.pl/nowy/final");
      expect(result.html).toBe("<html>koniec</html>");
      expect(fetchMock.mock.calls.map(([target]) => target)).toEqual([
        "https://example.pl/stary",
        "https://www.example.pl/przepis",
        "https://www.example.pl/nowy/przepis",
        "https://www.example.pl/nowy/final",
      ]);
    });

    it.each([
      ["localhost", "http://localhost/admin"],
      ["a decimal IPv4", "http://2130706433/"],
      ["a hex IPv4", "http://0x7f.1/"],
      ["a private IPv4", "http://10.0.0.1/"],
      ["an IPv6 loopback", "http://[::1]/"],
      ["an address with credentials", "https://user:pass@example.pl/"],
      ["a non-http scheme", "ftp://example.pl/x"],
    ])("rejects a redirect to %s without requesting it", async (_label, target) => {
      const fetchMock = sequence(redirect(target), page("sekret"));

      await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock }));

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("rejects more than 3 redirects", async () => {
      const fetchMock = sequence(
        redirect("https://example.pl/1"),
        redirect("https://example.pl/2"),
        redirect("https://example.pl/3"),
        redirect("https://example.pl/4"),
        page("za późno"),
      );

      const error = await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock }));

      expect(error.message).toBe("Strona przekierowuje zbyt wiele razy.");
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it("honours a lower redirect limit", async () => {
      const fetchMock = sequence(redirect("https://example.pl/1"), redirect("https://example.pl/2"));

      await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock, maxRedirects: 1 }));

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("rejects a redirect target the URL parser cannot read", async () => {
      const fetchMock = sequence(redirect("http://[zle"));

      await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock }));
    });

    it("reports a 3xx without a Location as an error status", async () => {
      const fetchMock = sequence(new Response(null, { status: 304 }));

      const error = await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock }));

      expect(error.message).toContain("304");
    });
  });

  describe("response checks", () => {
    it.each([404, 403, 500])("reports status %i with its code", async (status) => {
      const fetchMock = sequence(page("nie ma", HTML, status));

      const error = await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock }));

      expect(error.message).toContain(String(status));
    });

    it("rejects application/pdf as not a web page", async () => {
      const fetchMock = sequence(page("%PDF-1.4", { "content-type": "application/pdf" }));

      const error = await failureOf(fetchPage("https://example.pl/przepis.pdf", { fetch: fetchMock }));

      expect(error.message).toContain("To nie jest strona internetowa");
    });

    it("rejects a response without a content type", async () => {
      const fetchMock = sequence(new Response(new Uint8Array([60, 104]), { headers: {} }));

      await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock }));
    });
  });

  describe("body size", () => {
    it("cuts a body larger than the limit and marks it truncated", async () => {
      const fetchMock = sequence(page("a".repeat(5000)));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock, maxBytes: 1000 });

      expect(result.html).toBe("a".repeat(1000));
      expect(result.truncated).toBe(true);
    });

    it("does not mark a body of exactly the limit as truncated", async () => {
      const fetchMock = sequence(page("a".repeat(1000)));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock, maxBytes: 1000 });

      expect(result.html).toHaveLength(1000);
      expect(result.truncated).toBe(false);
    });

    it("stops reading the stream once the limit is passed", async () => {
      let pulls = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          controller.enqueue(new Uint8Array(400).fill(97));
        },
      });
      const fetchMock = sequence(page(stream));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock, maxBytes: 1000 });

      expect(result.truncated).toBe(true);
      expect(result.html).toHaveLength(1000);
      // Reads 400 + 400 + 200 of the third chunk; the stream's own read-ahead is small and bounded.
      expect(pulls).toBeLessThan(10);
    });

    it("applies the default limit of 600 000 bytes", async () => {
      const fetchMock = sequence(page("b".repeat(700_000)));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock });

      expect(result.html).toHaveLength(600_000);
      expect(result.truncated).toBe(true);
    });

    it("returns an empty page for an empty body", async () => {
      const fetchMock = sequence(new Response(null, { status: 200, headers: HTML }));

      await expect(fetchPage("https://example.pl/", { fetch: fetchMock })).resolves.toMatchObject({
        html: "",
        truncated: false,
      });
    });
  });

  describe("charset", () => {
    // "zażółć gęślą jaźń" in windows-1250
    const WINDOWS_1250 = new Uint8Array([
      0x7a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6, 0x20, 0x67, 0xea, 0x9c, 0x6c, 0xb9, 0x20, 0x6a, 0x61, 0x9f, 0xf1,
    ]);

    it("decodes the body by the charset of the header", async () => {
      const fetchMock = sequence(page(WINDOWS_1250, { "content-type": "text/html; charset=windows-1250" }));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock });

      expect(result.html).toBe("zażółć gęślą jaźń");
    });

    it("accepts a quoted, upper-case charset", async () => {
      const fetchMock = sequence(page(WINDOWS_1250, { "content-type": 'text/html; charset="WINDOWS-1250"' }));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock });

      expect(result.html).toBe("zażółć gęślą jaźń");
    });

    it("defaults to UTF-8 without a charset", async () => {
      const fetchMock = sequence(page("zażółć", { "content-type": "text/html" }));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock });

      expect(result.html).toBe("zażółć");
    });

    it("falls back to UTF-8 for an unknown charset", async () => {
      const fetchMock = sequence(page("zażółć", { "content-type": "text/html; charset=nie-ma-takiego" }));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock });

      expect(result.html).toBe("zażółć");
    });

    it("decodes a multi-byte character split across the size limit without throwing", async () => {
      // "ż" is two bytes; a limit of 3 bytes cuts the second "ż" in half.
      const fetchMock = sequence(page("żżż"));

      const result = await fetchPage("https://example.pl/", { fetch: fetchMock, maxBytes: 3 });

      expect(result.truncated).toBe(true);
      expect(result.html.startsWith("ż")).toBe(true);
    });
  });

  describe("failures", () => {
    it("reports a timeout error from fetch", async () => {
      const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new DOMException("Timed out", "TimeoutError"));

      const error = await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock }));

      expect(error.message).toBe("Strona nie odpowiedziała na czas.");
    });

    it("aborts a fetch that outlives the deadline", async () => {
      const fetchMock = vi.fn<typeof fetch>(
        (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(init.signal?.reason as Error);
            });
          }),
      );

      const error = await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock, timeoutMs: 20 }));

      expect(error.message).toBe("Strona nie odpowiedziała na czas.");
    });

    it("aborts a body that stalls past the deadline", async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("<html>"));
        },
      });
      const fetchMock = sequence(page(stream));

      const error = await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock, timeoutMs: 20 }));

      expect(error.message).toBe("Strona nie odpowiedziała na czas.");
    });

    it("reports a network exception as a connection failure", async () => {
      const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("fetch failed"));

      const error = await failureOf(fetchPage("https://example.pl/", { fetch: fetchMock }));

      expect(error.message).toBe("Nie udało się połączyć ze stroną.");
    });
  });
});
