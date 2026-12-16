import Link from "next/link";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";

import { requireAdmin } from "@/lib/admin-guard";
import { authOptions } from "@/lib/auth";
import { CURRENT_ACADEMIC_YEAR } from "@/lib/constants";

import NvsExamsAdmin from "./NvsExamsAdmin";

/** "2026-2027" → "2026-27". */
const [startYear, endYear] = CURRENT_ACADEMIC_YEAR.split("-");
const ACADEMIC_YEAR_LABEL = `${startYear}-${endYear.slice(2)}`;

// The year's NVS Exams for the Exam Data Tab (#613, PRD §7). `admin` only; a
// read-only admin sees the screen without working controls. The client
// component loads the list from `GET /api/admin/nvs-exams`.
export default async function NvsExamsAdminPage() {
  const access = await requireAdmin(await getServerSession(authOptions));
  if (!access.ok) redirect(access.status === 401 ? "/" : "/dashboard");

  return (
    <div className="min-h-screen bg-bg">
      <header className="bg-bg-card border-b border-border shadow-sm">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <Link href="/admin" className="text-text-muted hover:text-text-primary p-1 -m-1">
              <span className="sr-only">Admin</span>
              <svg aria-hidden="true" className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </Link>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-text-primary uppercase tracking-tight">
                NVS Exams <span className="font-mono">{ACADEMIC_YEAR_LABEL}</span>
              </h1>
              <p className="text-xs text-text-muted">Registration dates and status for the Exam Data tab</p>
            </div>
          </div>
          <span className="text-sm text-text-muted font-mono hidden sm:inline">{access.email}</span>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <NvsExamsAdmin readOnly={!!access.permission.read_only} />
      </main>
    </div>
  );
}
