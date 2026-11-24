import type { Page } from "@playwright/test";

/**
 * Resolves once every Astro island on the page has hydrated (Astro drops the island's `ssr` attribute then).
 * Use it before the first input into a React island whose submit is not idempotent (it creates a record):
 * input typed before hydration is lost, and such a submit must not be retried.
 */
export async function waitForIslands(page: Page): Promise<void> {
  await page.waitForFunction(() => !document.querySelector("astro-island[ssr]"));
}
