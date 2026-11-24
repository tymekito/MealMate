/**
 * The app's origin for the `Origin` header of state-changing `page.request` calls (MM-13): Astro's origin check
 * rejects form posts and body-less DELETEs without it, as a browser would always send it.
 */
export function appOrigin(baseURL: string | undefined): string {
  if (baseURL === undefined) {
    throw new Error("baseURL is not set — see use.baseURL in playwright.config.ts");
  }
  return new URL(baseURL).origin;
}
