import { describe, expect, it } from "vitest";
import {
  createRequestContext,
  getRequestContext,
  runWithRequestContext,
  setRequestUserId,
  type RequestContext,
} from "@/lib/request-context";

const ctx = (requestId: string): RequestContext => ({ requestId, method: "GET", route: "/x" });

describe("request context", () => {
  it("is undefined outside a run", () => {
    expect(getRequestContext()).toBeUndefined();
  });

  it("is available inside a run and gone after it", () => {
    const value = ctx("a");

    runWithRequestContext(value, () => {
      expect(getRequestContext()).toBe(value);
    });

    expect(getRequestContext()).toBeUndefined();
  });

  it("returns the value produced by the callback", () => {
    expect(runWithRequestContext(ctx("a"), () => 42)).toBe(42);
  });

  it("propagates through await", async () => {
    await runWithRequestContext(ctx("a"), async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 1));
      expect(getRequestContext()?.requestId).toBe("a");
    });
  });

  it("keeps parallel requests isolated", async () => {
    const seen: string[] = [];
    const handle = (id: string, delayMs: number) =>
      runWithRequestContext(ctx(id), async () => {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        setRequestUserId(`user-${id}`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        seen.push(`${getRequestContext()?.requestId}:${getRequestContext()?.userId}`);
      });

    await Promise.all([handle("a", 5), handle("b", 1), handle("c", 3)]);

    expect([...seen].sort()).toEqual(["a:user-a", "b:user-b", "c:user-c"]);
  });

  it("setRequestUserId mutates the current context", () => {
    const value = ctx("a");

    runWithRequestContext(value, () => {
      setRequestUserId("u1");
      expect(getRequestContext()?.userId).toBe("u1");
    });

    expect(value.userId).toBe("u1");
  });

  it("setRequestUserId is a no-op outside a run", () => {
    expect(() => {
      setRequestUserId("u1");
    }).not.toThrow();
    expect(getRequestContext()).toBeUndefined();
  });
});

describe("createRequestContext", () => {
  it("uses the cf-ray header as the request id", () => {
    const request = new Request("https://example.com/recipes/1", { headers: { "cf-ray": "8a1b2c3d4e-WAW" } });

    expect(createRequestContext(request, "/recipes/[id]", "/recipes/1")).toEqual({
      requestId: "8a1b2c3d4e-WAW",
      method: "GET",
      route: "/recipes/[id]",
    });
  });

  it("falls back to a UUID without cf-ray, different per request", () => {
    const request = new Request("https://example.com/", { method: "POST" });

    const first = createRequestContext(request, "/", "/");
    const second = createRequestContext(request, "/", "/");

    expect(first.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(first.requestId).not.toBe(second.requestId);
    expect(first.method).toBe("POST");
  });

  it("falls back to the pathname for an unknown route pattern", () => {
    const request = new Request("https://example.com/nope");

    expect(createRequestContext(request, "", "/nope").route).toBe("/nope");
  });

  it("starts without a user", () => {
    const request = new Request("https://example.com/");

    expect(createRequestContext(request, "/", "/").userId).toBeUndefined();
  });
});
