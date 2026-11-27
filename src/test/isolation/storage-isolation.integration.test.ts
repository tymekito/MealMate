import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/db/database.types";
import {
  getRecipePhotoPath,
  removeRecipePhotos,
  setRecipePhotoPath,
  signRecipePhotoUrls,
  uploadRecipePhoto,
} from "@/lib/services/recipes-repository";
import { RECIPE_PHOTOS_BUCKET, photoPathFor } from "@/lib/services/recipes";
import { saveEggRecipe } from "@/test/integration/fixtures";
import { createAnonClient, createUserPair, seedIngredientIds, type TestUser } from "@/test/integration/supabase";

/*
 * Storage isolation in the `recipe-photos` bucket (Risk #4, photo bucket): user B, signed in, cannot
 * read, list, sign, overwrite, update or remove user A's photo, pointing B's own `recipes.photo_path`
 * at A's object gives B no access through the app's helpers, and an anonymous client can neither list
 * nor upload. Isolation rests on the four `storage.objects` policies (first folder of the object name
 * = `auth.uid()`); the app builds every path as `<user.id>/<recipeId>/<uuid>.<ext>` and never checks
 * the owner of a stored `photo_path`, so only a two-user test catches a dropped or loosened policy.
 * Bucket limits (5 MB, mime allow-list) are Storage-API behaviour and are not asserted here.
 *
 * Every test follows the same shape: A uploads a small PNG under `<A>/<recipe>/<uuid>.png` through the
 * app's `uploadRecipePhoto` -> a positive control proves A reads (and signs) its own object -> B
 * attempts the operation -> the assertion covers B's result AND A's object downloaded again through
 * A's client, byte for byte. There is no service-role client, so "A's object is intact" is always A
 * downloading it again. Each PNG carries a unique trailer, so byte equality identifies the object.
 * Nothing is mocked. Uploaded objects stay in local storage until `npx supabase db reset`, like the
 * test users; names are unique per `it`.
 *
 * Expected outcomes come from the policies (own first folder for `authenticated`, no policy for
 * `anon`). The response shapes below were observed on a live run and are pinned:
 *   - Reads of an object the policy hides are "not found", not "forbidden": `download` and
 *     `createSignedUrl` fail with `statusCode` "404" (`Object not found`), for B and for anon.
 *     `createSignedUrls` (what `signRecipePhotoUrls` uses) succeeds as a call (`error: null`) and
 *     reports a per-path `error` plus `signedUrl: null`, so the helper returns an empty map (the
 *     error sentence and the duplicate `signedURL` key are Storage copy and are not pinned).
 *   - `list` of A's folders (`<A>` or `<A>/<recipe>`) returns `{ data: [], error: null }`, never an error.
 *   - `remove` of A's object returns `{ data: [], error: null }` (nothing removed, nothing reported).
 *   - Writes fail with `statusCode` "403" `AccessDenied` ("new row violates row-level security policy"):
 *     `upload` (new name or existing name, with and without `upsert`) and `update`. The
 *     `<B>/../<A>/...` key starts in B's folder, so the policy text alone would admit it; it is
 *     refused anyway (the Storage API evidently handles the `..` segments before the policy check),
 *     which is why the test pins only "refused with a 4xx and A's object intact", not the status or
 *     the mechanism.
 *   - anon: `upload` fails with 403, `list` is empty.
 */

// A valid 1x1 PNG; the bucket allows image/png.
const PNG_BASE = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

/** A valid PNG whose bytes are unique per call (a unique trailer after IEND, ignored by decoders). */
function uniquePng(): Uint8Array {
  const trailer = new TextEncoder().encode(`isolation-${crypto.randomUUID()}`);
  const bytes = new Uint8Array(PNG_BASE.length + trailer.length);
  bytes.set(PNG_BASE);
  bytes.set(trailer, PNG_BASE.length);
  return bytes;
}

function pngBlob(bytes: Uint8Array): Blob {
  // Copy into a fresh Uint8Array: `Blob` only accepts ArrayBuffer-backed views, not ArrayBufferLike ones.
  return new Blob([new Uint8Array(bytes)], { type: "image/png" });
}

interface UploadedPhoto {
  recipeId: string;
  /** Full object path, `<owner>/<recipeId>/<uuid>.png`. */
  path: string;
  /** The file name inside the recipe folder. */
  file: string;
  bytes: Uint8Array;
}

let EGG: string;

function seedRecipe(user: TestUser): Promise<string> {
  return saveEggRecipe(user, EGG, "Storage isolation");
}

/** `user` uploads a unique PNG for a new recipe of its own, exactly as the app builds the path. */
async function seedPhoto(user: TestUser): Promise<UploadedPhoto> {
  const recipeId = await seedRecipe(user);
  const file = `${crypto.randomUUID()}.png`;
  const path = photoPathFor(user.userId, recipeId, file.replace(/\.png$/, ""), "png");
  const bytes = uniquePng();
  await uploadRecipePhoto(user.supabase, path, pngBlob(bytes));
  return { recipeId, path, file, bytes };
}

/** The object's bytes as `client` downloads it; throws when the download fails. */
async function downloadBytes(client: SupabaseClient<Database>, path: string): Promise<Uint8Array> {
  const { data, error } = await client.storage.from(RECIPE_PHOTOS_BUCKET).download(path);
  if (error) {
    throw new Error(`Download of ${path} failed: ${error.message}`);
  }
  return new Uint8Array(await data.arrayBuffer());
}

/** A's object is still there with exactly the uploaded bytes (read through A's own client). */
async function expectIntact(a: TestUser, photo: UploadedPhoto): Promise<void> {
  expect(await downloadBytes(a.supabase, photo.path)).toEqual(photo.bytes);
}

/** Storage API failure: no data and an error carrying the HTTP-like `statusCode` ("403" denied, "404" not found). */
function expectStorageFailure(result: { data: unknown; error: unknown }, statusCode: "403" | "404"): void {
  expect(result.data).toBeNull();
  expect(result.error).toMatchObject({ statusCode });
}

function statusCodeOf(error: unknown): number {
  if (typeof error === "object" && error !== null && "statusCode" in error) {
    return Number(error.statusCode);
  }
  return Number.NaN;
}

/** Storage API refusal without pinning which one: no data and any 4xx `statusCode`. */
function expectClientError(result: { data: unknown; error: unknown }): void {
  expect(result.data).toBeNull();
  const statusCode = statusCodeOf(result.error);
  expect(statusCode).toBeGreaterThanOrEqual(400);
  expect(statusCode).toBeLessThan(500);
}

/** The file names `client` sees directly inside `folder`. Throws on error. */
async function listNames(client: SupabaseClient<Database>, folder: string): Promise<string[]> {
  const { data, error } = await client.storage.from(RECIPE_PHOTOS_BUCKET).list(folder);
  if (error) {
    throw new Error(`List of ${folder} failed: ${error.message}`);
  }
  return data.map((entry) => entry.name);
}

describe("storage isolation between two users (recipe-photos bucket)", () => {
  let a: TestUser;
  let b: TestUser;
  let anon: SupabaseClient<Database>;

  beforeAll(async () => {
    ({ a, b } = await createUserPair());
    anon = createAnonClient();
    EGG = (await seedIngredientIds(a.supabase, ["jajko"])).jajko;
  });

  it("download: A reads its own photo; B cannot download it", async () => {
    const photo = await seedPhoto(a);

    // Control: the object exists and A reads it.
    expect(await downloadBytes(a.supabase, photo.path)).toEqual(photo.bytes);

    const result = await b.supabase.storage.from(RECIPE_PHOTOS_BUCKET).download(photo.path);

    // The policy hides the row, so the Storage API answers "not found", not "forbidden".
    expectStorageFailure(result, "404");
    await expectIntact(a, photo);
  });

  it("list: A sees its photo in the folder; B lists nothing of A's folders", async () => {
    const photo = await seedPhoto(a);

    // Control: A lists its own recipe folder.
    expect(await listNames(a.supabase, `${a.userId}/${photo.recipeId}`)).toContain(photo.file);

    const recipeFolder = await b.supabase.storage.from(RECIPE_PHOTOS_BUCKET).list(`${a.userId}/${photo.recipeId}`);
    const userFolder = await b.supabase.storage.from(RECIPE_PHOTOS_BUCKET).list(a.userId);

    // Not an error: the policy hides the rows, so the listings are empty.
    expect(recipeFolder).toEqual({ data: [], error: null });
    expect(userFolder).toEqual({ data: [], error: null });
    await expectIntact(a, photo);
  });

  it("sign: A gets a working signed URL; B gets none, one or many", async () => {
    const photo = await seedPhoto(a);

    // Control: A signs its own object and the URL serves the uploaded bytes.
    const own = await a.supabase.storage.from(RECIPE_PHOTOS_BUCKET).createSignedUrl(photo.path, 60);
    expect(own.error).toBeNull();
    const signedUrl = own.data?.signedUrl;
    expect(signedUrl).toBeDefined();
    const served = await fetch(signedUrl ?? "");
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(photo.bytes);

    const single = await b.supabase.storage.from(RECIPE_PHOTOS_BUCKET).createSignedUrl(photo.path, 60);
    const many = await b.supabase.storage.from(RECIPE_PHOTOS_BUCKET).createSignedUrls([photo.path], 60);

    expectStorageFailure(single, "404");
    // The batch call succeeds as a whole and reports the refusal per path, with no URL.
    expect(many.error).toBeNull();
    expect(many.data).toHaveLength(1);
    const entry = (many.data ?? []).at(0);
    expect(entry?.path).toBe(photo.path);
    expect(entry?.error).toBeTruthy();
    expect(entry?.signedUrl).toBeNull();
    await expectIntact(a, photo);
  });

  it("upload: B cannot write into A's folder or overwrite A's object", async () => {
    const photo = await seedPhoto(a);
    const bytes = uniquePng();

    // Control: the same two calls (new name, upsert onto an existing name) succeed in B's own folder.
    const ownRecipeId = await seedRecipe(b);
    const ownPath = `${b.userId}/${ownRecipeId}/${crypto.randomUUID()}.png`;
    const ownFresh = await b.supabase.storage
      .from(RECIPE_PHOTOS_BUCKET)
      .upload(ownPath, pngBlob(bytes), { contentType: "image/png" });
    const ownOverwrite = await b.supabase.storage
      .from(RECIPE_PHOTOS_BUCKET)
      .upload(ownPath, pngBlob(bytes), { contentType: "image/png", upsert: true });
    expect(ownFresh.error).toBeNull();
    expect(ownOverwrite.error).toBeNull();
    expect(await downloadBytes(b.supabase, ownPath)).toEqual(bytes);

    const fresh = await b.supabase.storage
      .from(RECIPE_PHOTOS_BUCKET)
      .upload(`${a.userId}/${photo.recipeId}/${crypto.randomUUID()}.png`, pngBlob(bytes), {
        contentType: "image/png",
      });
    const overwrite = await b.supabase.storage
      .from(RECIPE_PHOTOS_BUCKET)
      .upload(photo.path, pngBlob(bytes), { contentType: "image/png", upsert: true });

    expectStorageFailure(fresh, "403");
    expectStorageFailure(overwrite, "403");
    expect(await listNames(a.supabase, `${a.userId}/${photo.recipeId}`)).toEqual([photo.file]);
    await expectIntact(a, photo);
  });

  it("update: B cannot replace A's object", async () => {
    const photo = await seedPhoto(a);

    // Control: the same `update` call replaces B's own object.
    const own = await seedPhoto(b);
    const replacement = uniquePng();
    const ownUpdate = await b.supabase.storage
      .from(RECIPE_PHOTOS_BUCKET)
      .update(own.path, pngBlob(replacement), { contentType: "image/png" });
    expect(ownUpdate.error).toBeNull();
    expect(await downloadBytes(b.supabase, own.path)).toEqual(replacement);

    const result = await b.supabase.storage
      .from(RECIPE_PHOTOS_BUCKET)
      .update(photo.path, pngBlob(uniquePng()), { contentType: "image/png" });

    expectStorageFailure(result, "403");
    await expectIntact(a, photo);
  });

  it("remove: B removes nothing of A's folder", async () => {
    const photo = await seedPhoto(a);

    const result = await b.supabase.storage.from(RECIPE_PHOTOS_BUCKET).remove([photo.path]);

    // Not an error: the policy hides the object, so nothing is removed and nothing is reported.
    expect(result).toEqual({ data: [], error: null });
    await expectIntact(a, photo);
    expect(await listNames(a.supabase, `${a.userId}/${photo.recipeId}`)).toEqual([photo.file]);
  });

  it("photo_path: B pointing its own recipe at A's path gets no URL and cannot remove A's object", async () => {
    const photo = await seedPhoto(a);
    const bRecipeId = await seedRecipe(b);

    // Control: B's own photo works through the same helpers, so the empty result below is about A's path.
    const own = await seedPhoto(b);
    await setRecipePhotoPath(b.supabase, own.recipeId, own.path);
    const ownStored = await getRecipePhotoPath(b.supabase, own.recipeId);
    expect(ownStored?.photoPath).toBe(own.path);
    const ownUrls = await signRecipePhotoUrls(b.supabase, [own.path]);
    expect(ownUrls.get(own.path)).toBeDefined();

    // The column is free text and the owner may update it: the redirect itself succeeds.
    await setRecipePhotoPath(b.supabase, bRecipeId, photo.path);
    const stored = await getRecipePhotoPath(b.supabase, bRecipeId);
    expect(stored?.photoPath).toBe(photo.path);

    const urls = await signRecipePhotoUrls(b.supabase, [photo.path]);
    await removeRecipePhotos(b.supabase, [photo.path]);

    // No URL: the helper drops the entries Storage refuses to sign.
    expect(urls.size).toBe(0);
    await expectIntact(a, photo);
    expect(await listNames(a.supabase, `${a.userId}/${photo.recipeId}`)).toEqual([photo.file]);
  });

  it("key traversal: B uploading to <B>/../<A>/... does not overwrite A's object", async () => {
    const photo = await seedPhoto(a);
    const traversal = `${b.userId}/../${a.userId}/${photo.recipeId}/${photo.file}`;

    const attempt = await b.supabase.storage
      .from(RECIPE_PHOTOS_BUCKET)
      .upload(traversal, pngBlob(uniquePng()), { contentType: "image/png", upsert: true });

    // Refused with some 4xx; the exact status depends on how Storage normalises the `..` segments.
    expectClientError(attempt);
    await expectIntact(a, photo);
    expect(await listNames(a.supabase, `${a.userId}/${photo.recipeId}`)).toEqual([photo.file]);
  });

  describe("anonymous client (no policy names the anon role)", () => {
    it("list and download: anon sees nothing of A's folder", async () => {
      const photo = await seedPhoto(a);

      const recipeFolder = await anon.storage.from(RECIPE_PHOTOS_BUCKET).list(`${a.userId}/${photo.recipeId}`);
      const download = await anon.storage.from(RECIPE_PHOTOS_BUCKET).download(photo.path);

      expect(recipeFolder).toEqual({ data: [], error: null });
      expectStorageFailure(download, "404");
      await expectIntact(a, photo);
    });

    it("upload: anon cannot write into A's folder", async () => {
      const photo = await seedPhoto(a);

      const result = await anon.storage
        .from(RECIPE_PHOTOS_BUCKET)
        .upload(`${a.userId}/${photo.recipeId}/${crypto.randomUUID()}.png`, pngBlob(uniquePng()), {
          contentType: "image/png",
        });

      expectStorageFailure(result, "403");
      expect(await listNames(a.supabase, `${a.userId}/${photo.recipeId}`)).toEqual([photo.file]);
      await expectIntact(a, photo);
    });
  });
});
