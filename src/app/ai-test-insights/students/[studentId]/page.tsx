import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import AiTestInsightsPerformanceCard from "@/components/ai-test-insights/AiTestInsightsPerformanceCard";
import AiTestInsightsStudentSections from "@/components/ai-test-insights/AiTestInsightsStudentSections";
import PageHeader from "@/components/PageHeader";
import { resolveAiTestInsightsStudentAccess } from "@/lib/ai-test-insights-access";
import { latestRequest } from "@/lib/ai-test-insights-requests";
import { readAiTestInsightsStudentCard } from "@/lib/ai-test-insights-student-card";
import { PROGRAM_ID_TO_LABEL } from "@/lib/constants";

// AI Test Insights Student page (physical centres only). Unauthenticated
// visitors redirect to `/`; every other access refusal renders `notFound()` so
// hidden and missing Students are indistinguishable. Optional `?centre=` picks
// the back link and, for multi-centre Students, which centre's School/Program
// this page and new Insight Requests use.

interface PageProps {
  params: Promise<{ studentId: string }>;
  searchParams?: Promise<{ centre?: string | string[] }>;
}

function firstValue(value: string | string[] | undefined): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

export default async function AiTestInsightsStudentPage({ params, searchParams }: PageProps) {
  const [{ studentId }, search] = await Promise.all([params, searchParams]);
  const access = await resolveAiTestInsightsStudentAccess(studentId, { centre: firstValue(search?.centre) });
  if (!access.authorized) {
    if (access.status === 401) redirect("/");
    notFound();
  }

  const { student } = access;
  const [card, request] = await Promise.all([
    readAiTestInsightsStudentCard(student),
    latestRequest(student.studentId),
  ]);
  if (!card) notFound();

  const backHref = access.centreNamedByPage
    ? `/centre/${student.centreId}?tab=ai_test_insights`
    : `/school/${encodeURIComponent(student.school.code)}?tab=ai_test_insights`;

  return (
    <div className="min-h-screen bg-bg">
      <PageHeader title="AI Test Insights" subtitle={student.school.code} userEmail={access.actor.email} />
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <Link
          href={backHref}
          className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded text-sm font-bold text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          <span aria-hidden="true">←</span> Back to AI Test Insights
        </Link>
        <AiTestInsightsStudentSections
          student={card}
          studentId={student.studentId}
          canEdit={student.canEdit}
          centreId={access.centreNamedByPage ? student.centreId : null}
          latestRequest={request}
        >
          <AiTestInsightsPerformanceCard
            schoolUdise={student.school.udise || student.school.code}
            grade={student.grade}
            program={PROGRAM_ID_TO_LABEL[student.programId] ?? null}
            uid={String(student.userId)}
          />
        </AiTestInsightsStudentSections>
      </main>
    </div>
  );
}
