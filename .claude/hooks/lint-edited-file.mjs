// PostToolUse (Write|Edit): lint ONLY the file the agent just edited — ESLint, plus
// lint:ui (design tokens) when the file is one of the guarded views.
// Failure: exit 2 + stderr, the only combination Claude sees next to the tool result.
import path from "node:path";
import {
  LINT_EXTENSIONS,
  UI_EXTENSIONS,
  block,
  checkoutOf,
  clip,
  editedFile,
  readPayload,
  registerCheckout,
  repoPath,
  runTool,
  runUiLint,
  sessionCwd,
} from "./lib.mjs";

const payload = await readPayload();
const file = editedFile(payload); // null: no path, not a file, or already deleted
if (!file) process.exit(0);

const ext = path.extname(file).toLowerCase();
const lint = LINT_EXTENSIONS.includes(ext);
const ui = UI_EXTENSIONS.includes(ext);
if (!lint && !ui) process.exit(0);

const root = checkoutOf(file, sessionCwd(payload));
if (!root) process.exit(0); // another repository (~/.claude, another project)
registerCheckout(payload, root);

const rel = repoPath(root, file);
const problems = [];

if (lint) {
  // No --fix: rewriting the file would make the agent's next Edit fail with "modified since read".
  const r = runTool(root, "eslint", "eslint", ["--quiet", "--no-warn-ignored", rel]);
  if (!r.ok) problems.push(`ESLint reported errors in ${rel}:\n${clip(r.output, 150)}`);
}
if (ui) {
  const r = runUiLint(root, [rel]);
  if (!r.ok) problems.push(`lint:ui — literal colours / palette classes / arbitrary values in ${rel} (use role tokens):\n${clip(r.output, 80)}`);
}

if (problems.length) block(problems.join("\n\n"));
process.exit(0);
