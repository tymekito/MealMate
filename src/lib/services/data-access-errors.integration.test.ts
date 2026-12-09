import { beforeAll, describe, expect, it } from "vitest";
import { DataAccessError } from "@/lib/data-access-error";
import { getTargetForDate } from "@/lib/services/daily-targets-repository";
import { createSignedInClient, type TestUser } from "@/test/integration/supabase";

/*
 * A real database error must leave the repository as a `DataAccessError` that keeps the Postgres code
 * and the original error as `cause`, with the message unchanged. `getTargetForDate` with a string that
 * is not a date makes Postgres reject `effective_from <= 'not-a-date'` (22007, invalid datetime format).
 * One file = one sign-up.
 */

/** Postgres `invalid_datetime_format`. */
const INVALID_DATETIME_FORMAT = "22007";

describe("data access errors from the repositories", () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createSignedInClient();
  });

  it("throws a DataAccessError with the Postgres code, the original error as cause and the usual message", async () => {
    const error = await getTargetForDate(user.supabase, "not-a-date").then(
      () => undefined,
      (thrown: unknown) => thrown,
    );

    expect(error).toBeInstanceOf(DataAccessError);
    const dataError = error as DataAccessError;
    expect(dataError.code).toBe(INVALID_DATETIME_FORMAT);
    expect(dataError.message).toMatch(/^Failed to load daily target: /);
    expect(dataError.cause).toBeDefined();
    expect(dataError.cause).toMatchObject({ code: INVALID_DATETIME_FORMAT });
    expect(dataError.message).toBe(`Failed to load daily target: ${(dataError.cause as Error).message}`);
  });
});
