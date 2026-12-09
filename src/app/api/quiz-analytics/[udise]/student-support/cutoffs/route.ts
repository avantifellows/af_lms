import { NextResponse } from "next/server";
import { withStudentSupportRead } from "@/lib/student-support-request";
import { getCutoffTable } from "@/lib/student-support";

/** The AL score table: JEE Main and NEET cutoff marks per category and level. */
export const GET = withStudentSupportRead(async () => {
  try {
    return NextResponse.json({ cutoffs: await getCutoffTable() });
  } catch (error) {
    console.error("AL cutoffs error:", error);
    return NextResponse.json({ error: "Failed to fetch the AL cutoffs" }, { status: 500 });
  }
});
