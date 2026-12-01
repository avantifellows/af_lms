import dotenv from "dotenv";
import path from "path";

// Load .env.test before anything else
dotenv.config({ path: path.resolve(__dirname, "../.env.test") });

import { removeLeftoverCoverage } from "./helpers/coverage-leftovers";
import { resetDatabase } from "./helpers/db";

export default async function globalSetup() {
  const removed = removeLeftoverCoverage();
  if (removed.length > 0) {
    console.log(`[e2e] Removed coverage data left by earlier runs: ${removed.join(", ")}`);
  }
  console.log("[e2e] Resetting test database...");
  await resetDatabase();
  console.log("[e2e] Test database ready.");
}
