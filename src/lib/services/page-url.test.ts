import { describe, expect, it } from "vitest";
import { checkFetchableUrl, extractMemberUrls } from "@/lib/services/page-url";

describe("checkFetchableUrl", () => {
  it.each([
    "https://www.example.pl/przepis",
    "http://example.com:80/x",
    "https://example.com:443/",
    "https://a.b.c/?q=1",
  ])("allows %s", (address) => {
    expect(checkFetchableUrl(new URL(address))).toBeNull();
  });

  it.each([
    ["a non-http scheme", "ftp://example.pl/plik"],
    ["localhost", "http://localhost"],
    ["a localhost subdomain", "http://sub.localhost"],
    ["a loopback IPv4", "http://127.0.0.1"],
    ["a decimal IPv4", "http://2130706433"],
    ["a hex IPv4", "http://0x7f.1"],
    ["an octal-looking IPv4", "http://0177.0.0.1"],
    ["an IPv6 loopback", "http://[::1]"],
    ["an IPv4-mapped IPv6", "http://[::ffff:7f00:1]"],
    ["a private 10.x address", "http://10.0.0.1"],
    ["a private 192.168.x address", "http://192.168.0.1"],
    ["a public IPv4 literal", "http://8.8.8.8"],
    ["credentials", "http://user:pass@example.pl"],
    ["a user without a password", "http://user@example.pl"],
    ["a custom port", "http://example.pl:8080"],
    ["a host without a dot", "http://intranet"],
    ["a .local host", "http://printer.local"],
    ["an .internal host", "http://svc.internal"],
    ["a trailing-dot localhost", "http://localhost./"],
  ])("rejects %s with a Polish reason", (_label, address) => {
    const reason = checkFetchableUrl(new URL(address));

    expect(reason).toEqual(expect.any(String));
    expect(reason).not.toBe("");
  });

  it("rejects an address longer than 2000 characters", () => {
    const address = `https://example.pl/${"a".repeat(2000)}`;

    expect(checkFetchableUrl(new URL(address))).toBe("Adres jest za długi.");
  });

  it("accepts an address of exactly 2000 characters", () => {
    const address = `https://example.pl/${"a".repeat(2000 - "https://example.pl/".length)}`;

    expect(address).toHaveLength(2000);
    expect(checkFetchableUrl(new URL(address))).toBeNull();
  });
});

describe("extractMemberUrls", () => {
  it("returns the normalised address without the punctuation after it", () => {
    expect(extractMemberUrls("zobacz https://a.pl/x, proszę")).toEqual(["https://a.pl/x"]);
  });

  it.each([
    ["a full stop", "Przepis: https://a.pl/x."],
    ["a closing bracket", "(https://a.pl/x)"],
    ["a question mark", "Czy dodasz https://a.pl/x?"],
    ["quotes", 'link "https://a.pl/x"'],
    ["angle brackets", "<https://a.pl/x>"],
    ["a markdown link", "[przepis](https://a.pl/x)"],
  ])("strips %s", (_label, text) => {
    expect(extractMemberUrls(text)).toEqual(["https://a.pl/x"]);
  });

  it("keeps a query string and its punctuation inside the address", () => {
    expect(extractMemberUrls("https://a.pl/p?id=1&b=2.")).toEqual(["https://a.pl/p?id=1&b=2"]);
  });

  it("adds https:// to a www. address", () => {
    expect(extractMemberUrls("wejdź na www.kuchnia.pl/przepis, dobra?")).toEqual(["https://www.kuchnia.pl/przepis"]);
  });

  it("does not read the www. of an https address a second time", () => {
    expect(extractMemberUrls("https://www.a.pl/x")).toEqual(["https://www.a.pl/x"]);
  });

  it("removes duplicates after normalising and keeps the order", () => {
    const text = "https://B.pl/x i https://a.pl/ oraz https://b.pl/x i https://A.pl";

    expect(extractMemberUrls(text)).toEqual(["https://b.pl/x", "https://a.pl/"]);
  });

  it("finds several addresses on separate lines", () => {
    expect(extractMemberUrls("http://a.pl/1\nhttps://b.pl/2")).toEqual(["http://a.pl/1", "https://b.pl/2"]);
  });

  it("skips spellings the URL parser rejects", () => {
    expect(extractMemberUrls("zły http://[zle i https://")).toEqual([]);
  });

  it("returns an empty list when there is no address", () => {
    expect(extractMemberUrls("dodaj mi przepis na owsiankę")).toEqual([]);
    expect(extractMemberUrls("")).toEqual([]);
  });

  it("returns addresses even when they must not be fetched; the check is separate", () => {
    expect(extractMemberUrls("http://localhost:4321/x")).toEqual(["http://localhost:4321/x"]);
  });
});
