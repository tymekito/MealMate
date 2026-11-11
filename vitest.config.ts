import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Standalone config: deliberately not built on astro.config.mjs so tests do not pull in the Cloudflare adapter.
export default defineConfig({
  resolve: {
    // Vite does not turn relative alias values into filesystem paths, so the alias must be absolute.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
