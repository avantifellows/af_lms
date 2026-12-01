import fs from "fs";
import path from "path";

const REPO_ROOT = path.resolve(__dirname, "../..");

// Raw coverage data an earlier run can leave on disk. Nothing reads it between
// runs, and each folder grows by gigabytes:
// - coverage/.cache: monocart's cache from a run that stopped (killed, or out
//   of memory) before its report was built. Left in place, it is merged into
//   the next run's report.
// - monocart-report/coverage/.cache: the same cache in monocart's default
//   folder, written by runs under another reporter before the fixtures stopped
//   collecting coverage for them.
// - .v8-coverage: Node's own dumps from when `test:e2e` set NODE_V8_COVERAGE.
const LEFTOVER_COVERAGE_DIRS = [
  "coverage/.cache",
  "monocart-report/coverage/.cache",
  ".v8-coverage",
];

/** Removes coverage data left by earlier runs; returns the folders it removed. */
export function removeLeftoverCoverage(): string[] {
  const removed: string[] = [];
  for (const dir of LEFTOVER_COVERAGE_DIRS) {
    const target = path.join(REPO_ROOT, dir);
    if (!fs.existsSync(target)) continue;
    fs.rmSync(target, { recursive: true, force: true });
    removed.push(dir);
  }
  return removed;
}
