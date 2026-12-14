import { NextResponse } from "next/server";
import { getAvailableGrades, getAvailablePrograms } from "@/lib/bigquery";
import {
  canReadNvsPerformance,
  performancePrograms,
  withPerformanceRead,
} from "@/lib/performance-program";
import { isNvsProgram } from "@/lib/constants";

export const GET = withPerformanceRead(async ({ auth, programFilter }, udise) => {
  try {
    const [grades, allPrograms] = await Promise.all([
      getAvailableGrades(udise, programFilter),
      getAvailablePrograms(udise),
    ]);

    // Restrict program tabs to the ones the caller may read via
    // performancePrograms (all for admins, JNV NVS for PMU roles, row
    // program_ids plus centre-seat programs for other roles). JNV NVS is
    // offered only to `nvs_performance` viewers (#553) and fails closed when
    // there is no permission row; MCP's program guard reads this list.
    const allowed = performancePrograms(auth.permission);
    let programs =
      allowed === "all" ? allPrograms : allPrograms.filter((p) => allowed.has(p));
    if (!canReadNvsPerformance(auth.permission)) {
      programs = programs.filter((p) => !isNvsProgram(p));
    }

    return NextResponse.json({ grades, programs });
  } catch (error) {
    console.error("Grades fetch error:", error);
    return NextResponse.json(
      { error: "Failed to fetch available grades" },
      { status: 500 }
    );
  }
});
