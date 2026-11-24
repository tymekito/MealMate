// PostToolUse (Write|Edit): run the unit tests related to the edited file.
// Unit project only: integration tests need local Supabase (`npm run test:integration`).
// `vitest related` exits 0 when no test depends on the file.
import path from "node:path";
import { TEST_EXTENSIONS, block, checkoutOf, clip, editedFile, readPayload, repoPath, runTool, sessionCwd } from "./lib.mjs";

const payload = await readPayload();
const file = editedFile(payload);
if (!file) process.exit(0);
if (!TEST_EXTENSIONS.includes(path.extname(file).toLowerCase())) process.exit(0);

const root = checkoutOf(file, sessionCwd(payload));
if (!root) process.exit(0);

const rel = repoPath(root, file);
const r = runTool(root, "vitest", "vitest", ["related", rel, "--run", "--project", "unit", "--passWithNoTests"]);
if (!r.ok) block(`Unit tests related to ${rel} fail:\n${clip(r.output, 120, "tail")}`);
process.exit(0);
