import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/admin-guard";
import { authOptions } from "@/lib/auth";
import { getTodayIST } from "@/lib/curriculum-date-helpers";
import { loadNvsExamAdminList } from "@/lib/exam-data";

const NO_STORE = { "Cache-Control": "no-store" };

// The `/admin/nvs-exams` screen's read (#613, PRD §7): every NVS Exam of the
// year, hidden ones included, with its window state and effective *In To
// record*. `admin` only, read-only admins included; gated before any data
// read. Never cached: the window rules are the server's IST date at this
// request.
export async function GET() {
  const access = await requireAdmin(await getServerSession(authOptions));
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status, headers: NO_STORE });

  try {
    return NextResponse.json(await loadNvsExamAdminList(getTodayIST()), { headers: NO_STORE });
  } catch (error) {
    // Error message only.
    console.error("NVS Exams admin load failed:", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Failed to load NVS Exams" }, { status: 500, headers: NO_STORE });
  }
}
