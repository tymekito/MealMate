// UI literal check: guarded views must use role tokens, not literal colours, palette classes or arbitrary values.
// Zero dependencies on purpose. Usage: node scripts/check-ui-literals.mjs [files...]
// With file arguments (e.g. from lint-staged) only the guarded ones are checked; without arguments, all guarded files.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUARDED_DIRS = [
  "src/components/dashboard/",
  "src/components/recipes/",
  "src/components/plan/",
  "src/components/shopping/",
  "src/pages/recipes/",
  "src/pages/plan/",
  "src/pages/shopping/",
];
const GUARDED_FILES = ["src/pages/dashboard.astro", "src/pages/dev/kitchen-sink.astro"];
// Only source files are scanned inside guarded directories (an .svg or .md note there is not a view).
const SCANNED_EXTENSIONS = [".astro", ".ts", ".tsx", ".css"];

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black";
const UTILITY = "bg|text|border|ring|outline|from|via|to|fill|stroke|shadow|divide|placeholder|caret|accent|decoration";
const LITERAL = new RegExp(
  [
    // Hex colours — but not in-page anchors (href="#add"), URL fragments or numeric entities (&#8203;).
    String.raw`(?<![&\w"'/])#[0-9a-fA-F]{3,8}\b`,
    // CSS colour functions.
    String.raw`\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color-mix)\(`,
    // Any Tailwind arbitrary value (p-[12px], w-[50%], bg-[red]) except CSS variables (-[--x]).
    String.raw`-\[(?!--)[^\]]+\]`,
    // Palette classes, including side/offset segments (border-t-red-500, ring-offset-slate-900).
    String.raw`\b(?:${UTILITY})(?:-(?:t|r|b|l|x|y|s|e|offset))?-(?:${PALETTE})\b`,
  ].join("|"),
  "g",
);

function toRepoPath(file) {
  return path.relative(ROOT, path.resolve(file)).split(path.sep).join("/");
}

function isGuarded(file) {
  return GUARDED_FILES.includes(file) || GUARDED_DIRS.some((dir) => file.startsWith(dir));
}

function listGuarded() {
  const files = GUARDED_FILES.filter((file) => existsSync(path.join(ROOT, file)));
  for (const dir of GUARDED_DIRS) {
    if (!existsSync(path.join(ROOT, dir))) continue;
    for (const entry of readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
      if (entry.isFile() && SCANNED_EXTENSIONS.includes(path.extname(entry.name))) {
        files.push(toRepoPath(path.join(entry.parentPath, entry.name)));
      }
    }
  }
  return files;
}

const args = process.argv.slice(2);
const files = args.length
  ? args.map(toRepoPath).filter((file) => isGuarded(file) && SCANNED_EXTENSIONS.includes(path.extname(file)))
  : listGuarded();

if (!files.length) {
  console.log("lint:ui — no guarded files to check");
  process.exit(0);
}

let hits = 0;
for (const file of files) {
  const lines = readFileSync(path.join(ROOT, file), "utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    for (const match of line.matchAll(LITERAL)) {
      hits++;
      console.log(`${file}:${index + 1}: ${match[0]}`);
    }
  });
}

console.log(
  hits
    ? `\n${hits} literal(s) in guarded views — use role tokens from src/styles/global.css instead`
    : `lint:ui — ${files.length} guarded file(s) clean`,
);
process.exit(hits ? 1 : 0);
