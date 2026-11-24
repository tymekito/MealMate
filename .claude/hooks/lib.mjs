// Shared helpers for the Claude Code agent hooks in this directory.
// Plain Node with no dependencies: this host has no `jq`, and the repo path contains spaces,
// so tools are started as `node <package bin>` instead of through `npx` / a shell.
//
// Signal contract (Claude Code): only exit 2 + stderr reaches the agent. Exit 0 means
// "checked and clean" or "nothing to check"; any other exit is a hook error only the user sees.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// What ESLint covers here (eslint.config.js: JS/TS, React, eslint-plugin-astro).
export const LINT_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".astro"];
// What scripts/check-ui-literals.mjs scans (it filters to the guarded views itself).
export const UI_EXTENSIONS = [".astro", ".ts", ".tsx", ".css"];
// What Vitest can relate to tests.
export const TEST_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
// Changes that can break the typecheck or the unit suite without a source extension.
export const CONFIG_FILES = ["package.json", "package-lock.json", "tsconfig.json"];

const PLAIN_ENV = { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" };
delete PLAIN_ENV.GREP_OPTIONS;

/** Payload from stdin. Empty or unparsable input is "nothing to check", never a failure. */
export async function readPayload() {
  let raw = "";
  try {
    for await (const chunk of process.stdin) raw += chunk;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Exit 2 with the message on stderr: the one channel Claude reads for PostToolUse and Stop. */
export function block(message) {
  process.stderr.write(message.endsWith("\n") ? message : `${message}\n`);
  process.exit(2);
}

export function sessionCwd(payload) {
  return typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
}

export function sessionId(payload) {
  return typeof payload.session_id === "string" ? payload.session_id.replace(/[^A-Za-z0-9_-]/g, "") : "";
}

/** Absolute, real path of the edited file (relative paths resolve against the payload cwd), or null. */
export function editedFile(payload) {
  const input = payload.tool_input && typeof payload.tool_input === "object" ? payload.tool_input : {};
  const raw = input.file_path ?? input.notebook_path;
  if (typeof raw !== "string" || !raw) return null;
  const file = path.resolve(sessionCwd(payload), raw);
  try {
    if (!statSync(file).isFile()) return null;
    // Real path: expands Windows 8.3 short names so it matches what git reports.
    return realpathSync.native(file);
  } catch {
    return null;
  }
}

export function git(cwd, args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: PLAIN_ENV });
  return r.status === 0 ? r.stdout : null;
}

function realDir(dir) {
  try {
    return realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
}

export function samePath(a, b) {
  const norm = (p) => {
    const n = path.resolve(p).replace(/\\/g, "/");
    return process.platform === "win32" ? n.toLowerCase() : n;
  };
  return norm(a) === norm(b);
}

export function toplevel(dir) {
  const out = git(dir, ["rev-parse", "--show-toplevel"]);
  return out ? realDir(out.trim()) : null;
}

function commonDir(dir) {
  const out = git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  return out ? out.trim() : null;
}

/**
 * Checkout of the edited file, or null when the file belongs to another repository
 * (~/.claude, another project). Any worktree of the session's repository counts.
 * Never $CLAUDE_PROJECT_DIR: after EnterWorktree it still names the start checkout.
 */
export function checkoutOf(file, cwd) {
  const root = toplevel(path.dirname(file));
  if (!root) return null;
  const repo = commonDir(root);
  const sessionRepo = commonDir(cwd);
  if (!repo || !sessionRepo || !samePath(repo, sessionRepo)) return null;
  return root;
}

export function repoPath(root, file) {
  return path.relative(root, file).split(path.sep).join("/");
}

function hooksTmp() {
  const dir = path.join(os.tmpdir(), "claude-hooks");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function registryFile(sid) {
  return path.join(hooksTmp(), `${sid}.roots`);
}

/** Remember a checkout the agent edited so the Stop hook sweeps it, even if it is not the session cwd. */
export function registerCheckout(payload, root) {
  const sid = sessionId(payload);
  if (!sid) return;
  try {
    appendFileSync(registryFile(sid), `${root}\n`);
  } catch {
    // The Stop hook still sweeps the session cwd; a lost registry entry only narrows that sweep.
  }
}

export function registeredCheckouts(payload) {
  const sid = sessionId(payload);
  if (!sid) return [];
  try {
    return readFileSync(registryFile(sid), "utf8").split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
}

export function clearRegistry(payload) {
  const sid = sessionId(payload);
  if (!sid) return;
  try {
    writeFileSync(registryFile(sid), "");
  } catch {
    // Nothing to clear.
  }
}

/** Fingerprint of the last end-of-turn sweep that came back clean, per checkout. */
function greenFile(root) {
  const key = Buffer.from(root.replace(/\\/g, "/").toLowerCase()).toString("base64url");
  return path.join(hooksTmp(), `green-${key}.txt`);
}

export function lastGreen(root) {
  try {
    return readFileSync(greenFile(root), "utf8");
  } catch {
    return "";
  }
}

export function markGreen(root, fingerprint) {
  try {
    writeFileSync(greenFile(root), fingerprint);
  } catch {
    // Without the cache the next turn simply sweeps again.
  }
}

/** Entry script of a locally installed package's bin, or null when the package is missing. */
function binScript(root, pkg, bin) {
  const manifest = path.join(root, "node_modules", pkg, "package.json");
  try {
    const json = JSON.parse(readFileSync(manifest, "utf8"));
    const rel = typeof json.bin === "string" ? json.bin : json.bin?.[bin];
    if (!rel) return null;
    const script = path.join(root, "node_modules", pkg, rel);
    return existsSync(script) ? script : null;
  } catch {
    return null;
  }
}

function runNode(root, script, args) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
    env: PLAIN_ENV,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) return { ok: false, output: `${path.basename(script)} could not start: ${r.error.message}` };
  return { ok: r.status === 0, output: stripAnsi(`${r.stdout ?? ""}${r.stderr ?? ""}`).trim() };
}

/** Run a local tool. A missing tool is a failure with a message, never a silent pass. */
export function runTool(root, pkg, bin, args) {
  const script = binScript(root, pkg, bin);
  if (!script) return { ok: false, output: `${pkg} is not installed in ${root} — run \`npm install\`.` };
  return runNode(root, script, args);
}

/** `npm run lint:ui` on the given repo paths (the script itself keeps only guarded views). */
export function runUiLint(root, files) {
  const script = path.join(root, "scripts", "check-ui-literals.mjs");
  if (!existsSync(script)) return { ok: false, output: `scripts/check-ui-literals.mjs is missing in ${root}.` };
  return runNode(root, script, files);
}

export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
}

/** Keep hook output readable for the model: at most `max` lines from the head or the tail. */
export function clip(text, max, from = "head") {
  const lines = text.split(/\r?\n/);
  if (lines.length <= max) return text;
  const kept = from === "head" ? lines.slice(0, max) : lines.slice(-max);
  const note = `… ${lines.length - max} more line(s) cut`;
  return from === "head" ? [...kept, note].join("\n") : [note, ...kept].join("\n");
}
