// Stop: sweep everything this turn changed before the agent finishes — one retry only.
//   ESLint + lint:ui on every changed file (also files rewritten through Bash, which never
//   reach the per-edit hooks), the whole unit suite (~5 s), then `astro check` (~30 s).
// Failure: exit 2 + stderr keeps the agent working; it gets ONE chance to fix
// (stop_hook_active), whatever is left goes to the commit gate.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  CONFIG_FILES,
  LINT_EXTENSIONS,
  UI_EXTENSIONS,
  block,
  clearRegistry,
  clip,
  git,
  lastGreen,
  markGreen,
  readPayload,
  registeredCheckouts,
  runTool,
  runUiLint,
  samePath,
  sessionCwd,
  toplevel,
} from "./lib.mjs";

const payload = await readPayload();

// Already sent back once by this hook: let it finish. (loop_count: Cursor, which imports .claude hooks.)
if (payload.stop_hook_active === true || Number(payload.loop_count ?? 0) > 0) process.exit(0);

// Checkouts to sweep: the session's (payload cwd follows EnterWorktree, $CLAUDE_PROJECT_DIR does not)
// plus every checkout lint-edited-file.mjs registered for this session.
const roots = [];
for (const candidate of [toplevel(sessionCwd(payload)), ...registeredCheckouts(payload)]) {
  if (candidate && existsSync(candidate) && !roots.some((r) => samePath(r, candidate))) roots.push(candidate);
}
if (!roots.length) {
  // Not silent: the user sees why nothing was checked.
  process.stdout.write(JSON.stringify({ systemMessage: `end-of-turn.mjs: no git checkout at ${sessionCwd(payload)}, nothing checked.` }));
  process.exit(0);
}

const zList = (out) => (out ?? "").split("\0").filter(Boolean);
const ext = (f) => path.extname(f).toLowerCase();

function changedFiles(root) {
  const tracked = git(root, ["diff", "--name-only", "-z", "HEAD"]) ?? git(root, ["diff", "--name-only", "-z", "--cached"]);
  const untracked = git(root, ["ls-files", "-o", "--exclude-standard", "-z"]);
  return [...new Set([...zList(tracked), ...zList(untracked)])].sort();
}

function fingerprint(root, files) {
  const hash = createHash("sha256").update(git(root, ["rev-parse", "HEAD"]) ?? "no-head");
  for (const f of files) {
    let content = "deleted";
    try {
      content = createHash("sha256").update(readFileSync(path.join(root, f))).digest("hex");
    } catch {
      // Deleted files still count: removing a module can break its importers.
    }
    hash.update(`\0${f}\0${content}`);
  }
  return hash.digest("hex");
}

const report = [];
const cleanRoots = [];

for (const root of roots) {
  const changed = changedFiles(root);
  const code = changed.filter((f) => LINT_EXTENSIONS.includes(ext(f)) || CONFIG_FILES.includes(path.basename(f)));
  const views = changed.filter((f) => UI_EXTENSIONS.includes(ext(f)));
  // Nothing that lint, tests or types look at (a Q&A turn, docs only): nothing to check here.
  if (!code.length && !views.length) continue;

  // Same files, same content as the last clean sweep (e.g. a Q&A turn on a dirty tree): already checked.
  const print = fingerprint(root, [...new Set([...code, ...views])].sort());
  if (lastGreen(root) === print) continue;

  const exists = (f) => existsSync(path.join(root, f));
  const problems = [];

  const lintFiles = code.filter((f) => LINT_EXTENSIONS.includes(ext(f)) && exists(f));
  if (lintFiles.length) {
    const r = runTool(root, "eslint", "eslint", ["--quiet", "--no-warn-ignored", ...lintFiles]);
    if (!r.ok) problems.push(`ESLint errors in changed files:\n${clip(r.output, 150)}`);
  }

  const uiFiles = views.filter(exists);
  if (uiFiles.length) {
    const r = runUiLint(root, uiFiles);
    if (!r.ok) problems.push(`lint:ui — literal colours / palette classes / arbitrary values (use role tokens):\n${clip(r.output, 80)}`);
  }

  if (code.length) {
    // The whole unit suite runs in ~5 s, so run all of it: it also catches a red test in a module
    // this turn only imported. Integration tests need local Supabase and stay manual / CI.
    const tests = runTool(root, "vitest", "vitest", ["run", "--project", "unit"]);
    if (!tests.ok) problems.push(`Unit tests fail (npm test):\n${clip(tests.output, 120, "tail")}`);

    // The gate from test-plan.md §5. It regenerates the gitignored .astro/ types itself.
    const types = runTool(root, "astro", "astro", ["check"]);
    if (!types.ok) {
      const diagnostics = types.output
        .split(/\r?\n/)
        .filter((line) => !/^\d{2}:\d{2}:\d{2} \[/.test(line)) // logger noise
        .join("\n")
        .trim();
      problems.push(`Typecheck fails (astro check):\n${clip(diagnostics || types.output, 150)}`);
    }
  }

  if (problems.length) report.push(`== ${root}\n${problems.join("\n\n")}`);
  else cleanRoots.push([root, print]);
}

for (const [root, print] of cleanRoots) markGreen(root, print);

if (report.length) block(`Fix these before you finish:\n\n${report.join("\n\n")}`);

// Green: the registered checkouts are clean, start the next turn with an empty registry.
clearRegistry(payload);
process.exit(0);
