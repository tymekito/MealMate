// Pre-commit gate (husky → .husky/pre-commit → lint-staged): lint and tests for STAGED files only.
// lint-staged appends the staged paths to each string command; commands in one array run in order,
// different globs run in parallel. Unstaged changes of partially staged files are hidden while it runs.
// Typecheck (`astro check`, ~30 s) and integration tests (local Supabase) are not here: CI runs them.

/** @type {import("lint-staged").Configuration} */
export default {
  // Everything ESLint covers (eslint.config.js). --no-warn-ignored: staged files the config ignores
  // (.claude/**, src/db/database.types.ts) are skipped quietly instead of warning.
  // Then the unit tests that depend on the staged files (import graph); exits 0 when none do.
  "*.{ts,tsx,js,jsx,mjs,cjs,astro}": [
    "eslint --fix --no-warn-ignored",
    "vitest related --run --project unit --passWithNoTests",
  ],
  // lint:ui — the script keeps only guarded views and scans the same extensions.
  "*.{astro,ts,tsx,css}": "node scripts/check-ui-literals.mjs",
  "*.{json,css,md}": "prettier --write",
  // The agent hooks are spawned by their test, not imported, so `vitest related` cannot see them.
  ".claude/{hooks/*.mjs,settings.json}": () => "vitest run --project unit src/test/hooks/agent-hooks.test.ts",
};
