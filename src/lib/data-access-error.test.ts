import { describe, expect, it } from "vitest";
import { DataAccessError, dbError } from "@/lib/data-access-error";

describe("dbError", () => {
  it("copies code, details and hint from a Postgrest-shaped error", () => {
    const source = { message: "duplicate key", code: "23505", details: "Key (name)=(x) exists", hint: "use another" };

    const error = dbError("Failed to save recipe", source);

    expect(error.code).toBe("23505");
    expect(error.details).toBe("Key (name)=(x) exists");
    expect(error.hint).toBe("use another");
    expect(error.status).toBeUndefined();
  });

  it("maps a Storage statusCode to code and keeps the numeric status", () => {
    const source = Object.assign(new Error("Object not found"), { statusCode: "404", status: 404 });

    const error = dbError("Failed to load photo", source);

    expect(error.code).toBe("404");
    expect(error.status).toBe(404);
  });

  it("prefers code over statusCode", () => {
    const error = dbError("x", { message: "m", code: "PGRST116", statusCode: "406" });

    expect(error.code).toBe("PGRST116");
  });

  it("accepts a plain Error", () => {
    const source = new Error("boom");

    const error = dbError("Failed", source);

    expect(error.code).toBeUndefined();
    expect(error.details).toBeUndefined();
    expect(error.hint).toBeUndefined();
    expect(error.cause).toBe(source);
  });

  it("builds the same message as the old template", () => {
    expect(dbError("Failed to load recipes", { message: "connection reset" }).message).toBe(
      "Failed to load recipes: connection reset",
    );
  });

  it("keeps the source as cause", () => {
    const source = { message: "m", code: "1" };

    expect(dbError("x", source).cause).toBe(source);
  });

  it("is an Error and a DataAccessError named accordingly", () => {
    const error = dbError("x", { message: "m" });

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(DataAccessError);
    expect(error.name).toBe("DataAccessError");
    expect(error.stack).toEqual(expect.any(String));
  });

  it("ignores non-string details and hints", () => {
    const error = dbError("x", { message: "m", details: { a: 1 }, hint: null });

    expect(error.details).toBeUndefined();
    expect(error.hint).toBeUndefined();
  });
});
