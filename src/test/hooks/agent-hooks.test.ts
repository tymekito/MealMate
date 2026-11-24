// Proof for the Claude Code agent hooks in .claude/hooks/ (wired in .claude/settings.json).
// Each case pipes a hook payload into the REAL script and asserts the exit code and the channel:
// Claude only sees exit 2 + stderr. Every case gets its own throwaway git repo whose committed
// node_modules hold stub eslint / vitest / astro packages that fail on a marker string
// (LINT_ERROR, TEST_FAILS, TYPE_ERROR) and log each call. Real: node, git, the hook scripts and
// scripts/check-ui-literals.mjs. Nothing touches the developer's tree.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));
const HOOKS = path.join(REPO, ".claude", "hooks");
const OPTIONS = { timeout: 30_000 };

const SCAN = `import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
function scan(marker, pick) {
  return readdirSync("src", { recursive: true })
    .map((f) => path.join("src", String(f)).split(path.sep).join("/"))
    .filter((f) => statSync(f).isFile() && pick(f) && readFileSync(f, "utf8").includes(marker));
}
function log(line) {
  if (process.env.HOOK_STUB_LOG) appendFileSync(process.env.HOOK_STUB_LOG, line + "\\n");
}
`;

const ESLINT_STUB = `${SCAN}
const args = process.argv.slice(2);
log("eslint " + args.join(" "));
const bad = args.filter((a) => !a.startsWith("--")).filter((f) => readFileSync(f, "utf8").includes("LINT_ERROR"));
for (const f of bad) console.log(f + "\\n  1:14  error  'LINT_ERROR' is assigned a value but never used  @typescript-eslint/no-unused-vars");
process.exit(bad.length ? 1 : 0);
`;

const VITEST_STUB = `${SCAN}
log("vitest " + process.argv.slice(2).join(" "));
const failing = scan("TEST_FAILS", (f) => f.endsWith(".test.ts"));
for (const f of failing) console.log(" FAIL  " + f + " > adds\\nAssertionError: expected 1 to be 2");
process.exit(failing.length ? 1 : 0);
`;

const ASTRO_STUB = `${SCAN}
log("astro " + process.argv.slice(2).join(" "));
console.log("12:00:00 [check] Getting diagnostics for Astro files...");
const broken = scan("TYPE_ERROR", () => true);
for (const f of broken) console.log(f + ":1:14 - error ts(2322): Type 'number' is not assignable to type 'string'.");
console.log("Result: " + broken.length + " error(s)");
process.exit(broken.length ? 1 : 0);
`;

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

interface Fixture {
  root: string;
  env: Record<string, string>;
  log: string;
}

let base = "";
let template = "";

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function put(root: string, rel: string, content: string): void {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), content);
}

function stubPackage(root: string, name: string, binName: string, binPath: string, source: string): void {
  put(root, `node_modules/${name}/package.json`, JSON.stringify({ name, type: "module", bin: { [binName]: binPath } }));
  put(root, `node_modules/${name}/${binPath}`, source);
}

beforeAll(() => {
  // Real path: on Windows os.tmpdir() can be an 8.3 short name, git reports the long one.
  base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), "agent-hooks-")));
  template = path.join(base, "template");
  put(template, "package.json", JSON.stringify({ name: "fixture", private: true, type: "module" }));
  put(template, "README.md", "# fixture\n");
  put(template, "src/lib/clean.ts", "export const ok = 1;\n");
  put(template, "src/lib/clean.test.ts", "// passes\n");
  put(template, "src/components/dashboard/Panel.tsx", 'export const Panel = () => <div className="bg-primary" />;\n');
  put(template, "src/pages/index.astro", "<h1>fixture</h1>\n");
  put(
    template,
    "scripts/check-ui-literals.mjs",
    readFileSync(path.join(REPO, "scripts", "check-ui-literals.mjs"), "utf8"),
  );
  stubPackage(template, "eslint", "eslint", "bin/eslint.js", ESLINT_STUB);
  stubPackage(template, "vitest", "vitest", "vitest.mjs", VITEST_STUB);
  stubPackage(template, "astro", "astro", "bin/astro.mjs", ASTRO_STUB);
  git(template, "init", "-q", "-b", "main");
  git(template, "config", "user.name", "hook-test");
  git(template, "config", "user.email", "hook-test@example.invalid");
  git(template, "config", "commit.gpgsign", "false");
  git(template, "config", "core.autocrlf", "false");
  git(template, "add", "-A");
  git(template, "commit", "-q", "-m", "fixture");
});

afterAll(() => {
  if (base) rmSync(base, { recursive: true, force: true, maxRetries: 3 });
});

function fixture(): Fixture {
  const dir = mkdtempSync(path.join(base, "case-"));
  const root = path.join(dir, "repo");
  cpSync(template, root, { recursive: true });
  const tmp = path.join(dir, "tmp");
  mkdirSync(tmp);
  const log = path.join(dir, "calls.log");
  // Own temp dir per case: the per-session registry and the green-sweep cache live there.
  return { root, log, env: { TMPDIR: tmp, TEMP: tmp, TMP: tmp, HOOK_STUB_LOG: log, CLAUDE_PROJECT_DIR: root } };
}

function calls(f: Fixture): string[] {
  return existsSync(f.log) ? readFileSync(f.log, "utf8").split("\n").filter(Boolean) : [];
}

function run(command: string, args: string[], input: string, cwd: string, env: Record<string, string>): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    child.on("error", reject);
    child.on("close", (status) => {
      resolve({ status, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

function hook(script: string, payload: unknown, f: Fixture, extraEnv: Record<string, string> = {}): Promise<Run> {
  const input = typeof payload === "string" ? payload : JSON.stringify(payload);
  return run(process.execPath, [path.join(HOOKS, script)], input, f.root, { ...f.env, ...extraEnv });
}

function edit(f: Fixture, filePath: string, cwd = f.root) {
  return {
    session_id: "s1",
    cwd,
    hook_event_name: "PostToolUse",
    tool_name: "Edit",
    tool_input: { file_path: filePath },
  };
}

function stop(f: Fixture, extra: Record<string, unknown> = {}) {
  return { session_id: "s1", cwd: f.root, hook_event_name: "Stop", stop_hook_active: false, ...extra };
}

const abs = (f: Fixture, rel: string) => path.join(f.root, rel);

describe.concurrent("lint-edited-file.mjs (PostToolUse Write|Edit)", OPTIONS, () => {
  it("blocks with exit 2 + stderr naming the file and the rule when ESLint fails", async () => {
    const f = fixture();
    put(f.root, "src/lib/bad.ts", "export const LINT_ERROR = 1;\n");
    const r = await hook("lint-edited-file.mjs", edit(f, abs(f, "src/lib/bad.ts")), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("src/lib/bad.ts");
    expect(r.stderr).toContain("no-unused-vars");
    expect(r.stdout).toBe("");
    // Only the edited file, never the whole project.
    expect(calls(f)).toEqual(["eslint --quiet --no-warn-ignored src/lib/bad.ts"]);
  });

  it("passes a clean file", async () => {
    const f = fixture();
    const r = await hook("lint-edited-file.mjs", edit(f, abs(f, "src/lib/clean.ts")), f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toHaveLength(1);
  });

  it("resolves a relative path against the payload cwd", async () => {
    const f = fixture();
    put(f.root, "src/lib/bad.ts", "export const LINT_ERROR = 1;\n");
    const r = await hook("lint-edited-file.mjs", edit(f, "src/lib/bad.ts"), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("src/lib/bad.ts");
  });

  it("blocks a literal colour in a guarded view through the real lint:ui script", async () => {
    const f = fixture();
    put(
      f.root,
      "src/components/dashboard/Panel.tsx",
      'export const Panel = () => <div className="bg-purple-600" />;\n',
    );
    const r = await hook("lint-edited-file.mjs", edit(f, abs(f, "src/components/dashboard/Panel.tsx")), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("lint:ui");
    expect(r.stderr).toContain("src/components/dashboard/Panel.tsx:1: bg-purple");
  });

  it("skips a file type no linter covers", async () => {
    const f = fixture();
    const r = await hook("lint-edited-file.mjs", edit(f, abs(f, "README.md")), f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toEqual([]);
  });

  it("skips a path that does not exist", async () => {
    const f = fixture();
    const r = await hook("lint-edited-file.mjs", edit(f, abs(f, "src/lib/gone.ts")), f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toEqual([]);
  });

  it.each(["", "not json", "{}", JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } })])(
    "treats payload %j as nothing to check",
    async (payload) => {
      const f = fixture();
      const r = await hook("lint-edited-file.mjs", payload, f);
      expect(r).toMatchObject({ status: 0, stderr: "" });
      expect(calls(f)).toEqual([]);
    },
  );

  it("skips a broken file that belongs to another repository", async () => {
    const f = fixture();
    const other = fixture();
    put(other.root, "src/lib/bad.ts", "export const LINT_ERROR = 1;\n");
    const r = await hook("lint-edited-file.mjs", edit(f, abs(other, "src/lib/bad.ts")), f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toEqual([]);
  });

  it("fails visibly (exit 2) when ESLint is not installed", async () => {
    const f = fixture();
    rmSync(abs(f, "node_modules/eslint"), { recursive: true });
    const r = await hook("lint-edited-file.mjs", edit(f, abs(f, "src/lib/clean.ts")), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("eslint is not installed");
  });
});

describe.concurrent("related-tests.mjs (PostToolUse Write|Edit)", OPTIONS, () => {
  it("blocks when a related unit test fails, running only the unit project", async () => {
    const f = fixture();
    put(f.root, "src/lib/clean.test.ts", "// TEST_FAILS\n");
    const r = await hook("related-tests.mjs", edit(f, abs(f, "src/lib/clean.ts")), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Unit tests related to src/lib/clean.ts fail");
    expect(r.stderr).toContain("AssertionError");
    expect(calls(f)).toEqual(["vitest related src/lib/clean.ts --run --project unit --passWithNoTests"]);
  });

  it("passes when the related tests pass", async () => {
    const f = fixture();
    const r = await hook("related-tests.mjs", edit(f, abs(f, "src/lib/clean.ts")), f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
  });

  it.each(["README.md", "src/pages/index.astro"])("skips %s, which Vitest cannot relate", async (rel) => {
    const f = fixture();
    const r = await hook("related-tests.mjs", edit(f, abs(f, rel)), f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toEqual([]);
  });

  it.each(["", "not json", "{}"])("treats payload %j as nothing to check", async (payload) => {
    const f = fixture();
    const r = await hook("related-tests.mjs", payload, f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
  });

  it("fails visibly (exit 2) when Vitest is not installed", async () => {
    const f = fixture();
    rmSync(abs(f, "node_modules/vitest"), { recursive: true });
    const r = await hook("related-tests.mjs", edit(f, abs(f, "src/lib/clean.ts")), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("vitest is not installed");
  });
});

describe.concurrent("end-of-turn.mjs (Stop)", OPTIONS, () => {
  it("passes without running any check when nothing changed", async () => {
    const f = fixture();
    const r = await hook("end-of-turn.mjs", stop(f), f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toEqual([]);
  });

  it("passes without running any check when only docs changed", async () => {
    const f = fixture();
    put(f.root, "README.md", "# changed\n");
    const r = await hook("end-of-turn.mjs", stop(f), f);
    expect(r).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toEqual([]);
  });

  it("catches a lint error written straight to disk (no per-edit payload) and names the file", async () => {
    const f = fixture();
    put(f.root, "src/lib/clean.ts", "export const LINT_ERROR = 1;\n");
    put(f.root, "src/lib/new.ts", "export const LINT_ERROR = 2;\n");
    const r = await hook("end-of-turn.mjs", stop(f), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Fix these before you finish");
    expect(r.stderr).toContain("src/lib/clean.ts");
    expect(r.stderr).toContain("src/lib/new.ts"); // untracked files are swept too
  });

  it("reports an astro check type error without the logger noise", async () => {
    const f = fixture();
    put(f.root, "src/lib/clean.ts", "export const ok: string = 1; // TYPE_ERROR\n");
    const r = await hook("end-of-turn.mjs", stop(f), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Typecheck fails (astro check)");
    expect(r.stderr).toContain("src/lib/clean.ts:1:14 - error ts(2322)");
    expect(r.stderr).not.toContain("[check]");
  });

  it("reports a failing unit test from the whole unit suite", async () => {
    const f = fixture();
    put(f.root, "src/lib/clean.test.ts", "// TEST_FAILS\n");
    const r = await hook("end-of-turn.mjs", stop(f), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Unit tests fail");
    expect(calls(f)).toContain("vitest run --project unit");
  });

  it("reports lint:ui in a changed guarded view", async () => {
    const f = fixture();
    put(f.root, "src/components/dashboard/Panel.tsx", 'export const Panel = () => <div className="p-[12px]" />;\n');
    const r = await hook("end-of-turn.mjs", stop(f), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("lint:ui");
    expect(r.stderr).toContain("src/components/dashboard/Panel.tsx:1: -[12px]");
  });

  it.each([{ stop_hook_active: true }, { loop_count: 1 }])(
    "lets the agent finish on the retry (%j) although the error remains",
    async (retry) => {
      const f = fixture();
      put(f.root, "src/lib/clean.ts", "export const LINT_ERROR = 1;\n");
      const r = await hook("end-of-turn.mjs", stop(f, retry), f);
      expect(r).toMatchObject({ status: 0, stderr: "" });
      expect(calls(f)).toEqual([]);
    },
  );

  it("runs every check on a clean change, then skips the same unchanged state", async () => {
    const f = fixture();
    put(f.root, "src/lib/clean.ts", "export const ok = 2;\n");
    const first = await hook("end-of-turn.mjs", stop(f), f);
    expect(first).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toEqual([
      "eslint --quiet --no-warn-ignored src/lib/clean.ts",
      "vitest run --project unit",
      "astro check",
    ]);

    const again = await hook("end-of-turn.mjs", stop(f), f);
    expect(again).toMatchObject({ status: 0, stderr: "" });
    expect(calls(f)).toHaveLength(3);

    put(f.root, "src/lib/clean.ts", "export const LINT_ERROR = 3;\n");
    const changed = await hook("end-of-turn.mjs", stop(f), f);
    expect(changed.status).toBe(2);
  });

  it("sweeps the session checkout (payload cwd), not $CLAUDE_PROJECT_DIR", async () => {
    const f = fixture();
    const other = fixture();
    put(other.root, "src/lib/clean.ts", "export const LINT_ERROR = 1;\n");
    const r = await hook("end-of-turn.mjs", stop(f), f, { CLAUDE_PROJECT_DIR: other.root });
    expect(r).toMatchObject({ status: 0, stderr: "" });
  });

  it("sweeps a sibling worktree that the per-edit hook registered for the session", async () => {
    const f = fixture();
    const wt = path.join(path.dirname(f.root), "wt");
    git(f.root, "worktree", "add", "-q", "-b", "side", wt);
    put(wt, "src/lib/side.ts", "export const LINT_ERROR = 1;\n");

    const perEdit = await hook("lint-edited-file.mjs", edit(f, path.join(wt, "src/lib/side.ts")), f);
    expect(perEdit.status).toBe(2); // same repository, other checkout: still checked

    const r = await hook("end-of-turn.mjs", stop(f), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("src/lib/side.ts");
    expect(r.stderr).toContain(`== ${realpathSync.native(wt)}`);
  });

  it("says why nothing was checked when the cwd is not a git checkout", async () => {
    const f = fixture();
    const outside = mkdtempSync(path.join(base, "no-git-"));
    const r = await hook("end-of-turn.mjs", { session_id: "s1", cwd: outside, stop_hook_active: false }, f);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("systemMessage");
    expect(r.stdout).toContain("nothing checked");
  });

  it("fails visibly (exit 2) when the typechecker is not installed", async () => {
    const f = fixture();
    rmSync(abs(f, "node_modules/astro"), { recursive: true });
    put(f.root, "src/lib/clean.ts", "export const ok = 2;\n");
    const r = await hook("end-of-turn.mjs", stop(f), f);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("astro is not installed");
  });

  it.each(["", "not json"])(
    "with payload %j sweeps the process cwd and stays green on a clean tree",
    async (payload) => {
      const f = fixture();
      const r = await hook("end-of-turn.mjs", payload, f);
      expect(r).toMatchObject({ status: 0, stderr: "" });
    },
  );
});

interface HookEntry {
  type: string;
  command: string;
  timeout: number;
}
interface Settings {
  hooks: { PostToolUse: { matcher: string; hooks: HookEntry[] }[]; Stop: { hooks: HookEntry[] }[] };
}

function findBash(): string | null {
  if (process.platform !== "win32") return "bash";
  // Claude Code runs hook commands in Git Bash on Windows; never WSL's System32\bash.exe.
  const candidates = [
    process.env.CLAUDE_CODE_GIT_BASH_PATH,
    "C:\\Program Files\\Git\\bin\\bash.exe",
    "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
  ];
  return candidates.find((c): c is string => typeof c === "string" && existsSync(c)) ?? null;
}
const BASH = findBash();

describe.concurrent(".claude/settings.json hook commands", OPTIONS, () => {
  const settings = JSON.parse(readFileSync(path.join(REPO, ".claude", "settings.json"), "utf8")) as Settings;
  const perEdit = settings.hooks.PostToolUse.flatMap((group) =>
    group.hooks.map((h) => ({ event: "PostToolUse", ...h })),
  );
  const atStop = settings.hooks.Stop.flatMap((group) => group.hooks.map((h) => ({ event: "Stop", ...h })));
  const all = [...perEdit, ...atStop];

  it("registers the per-edit scripts on Write|Edit and the sweep on Stop, timeouts in seconds", () => {
    expect(settings.hooks.PostToolUse.map((group) => group.matcher)).toEqual(["Write|Edit"]);
    expect(perEdit.map((h) => path.basename(h.command.replace(/"$/, "")))).toEqual([
      "lint-edited-file.mjs",
      "related-tests.mjs",
    ]);
    expect(atStop.map((h) => path.basename(h.command.replace(/"$/, "")))).toEqual(["end-of-turn.mjs"]);
    for (const h of all) {
      expect(h.type).toBe("command");
      expect(h.timeout).toBeGreaterThanOrEqual(30);
      expect(h.timeout).toBeLessThanOrEqual(600); // 10000 would be ~3 hours, not 10 s
    }
  });

  it.skipIf(!BASH).each(all.map((h) => [path.basename(h.command.replace(/"$/, "")), h] as const))(
    "%s: the command reaches its script from a subdirectory with a stale $CLAUDE_PROJECT_DIR",
    async (_name, h) => {
      const f = fixture();
      const env = { ...f.env, CLAUDE_PROJECT_DIR: path.join(base, "does-not-exist") };
      const payload = h.event === "Stop" ? '{"stop_hook_active":true}' : "{}";
      const cwd = path.join(REPO, "src");
      const ok = await run(BASH ?? "bash", ["-c", h.command], payload, cwd, env);
      expect(ok).toMatchObject({ status: 0, stderr: "" });
      // Control: the same command pointing at a missing script must not pass.
      const missing = await run(
        BASH ?? "bash",
        ["-c", h.command.replace(/\.mjs"$/, '-missing.mjs"')],
        payload,
        cwd,
        env,
      );
      expect(missing.status).not.toBe(0);
    },
  );
});
