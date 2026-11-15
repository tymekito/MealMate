import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

// Standalone config: deliberately not built on astro.config.mjs so tests do not pull in the Cloudflare adapter.
export default defineConfig({
  resolve: {
    // Vite does not turn relative alias values into filesystem paths, so the alias must be absolute.
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    projects: [
      {
        // `npm test` (and CI) runs only this project: pure logic, no database.
        extends: true,
        test: {
          name: "unit",
          include: ["src/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "src/**/*.integration.test.ts"],
          environment: "node",
        },
      },
      {
        // `npm run test:integration`: real local Supabase, see src/test/integration/.
        extends: true,
        test: {
          name: "integration",
          include: ["src/**/*.integration.test.ts"],
          globalSetup: ["src/test/integration/global-setup.ts"],
          environment: "node",
          testTimeout: 20_000,
          hookTimeout: 20_000,
        },
      },
    ],
  },
});
