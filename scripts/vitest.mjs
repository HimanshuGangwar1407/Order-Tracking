// Runs Vitest with a normalised working directory (used by `npm test` / `npm run test:watch`).
//
// Windows: VS Code terminals start in `c:\...` (lower-case drive letter) while Vite/Vitest
// normalise paths to `C:\...`. The mismatch loads Vitest's runner twice and every test file fails
// with "Vitest failed to find the current suite". Changing directory inside vitest.config is too
// late, so start Vitest in a child process whose cwd has an upper-case drive letter.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const cwd = process.platform === "win32" ? process.cwd().replace(/^[a-z]:/, (d) => d.toUpperCase()) : process.cwd();
const cli = join(cwd, "node_modules", "vitest", "vitest.mjs");

const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { cwd, stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
