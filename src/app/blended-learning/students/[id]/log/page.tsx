import { ArrowLeft, FileText } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { Card } from "@/components/ui";
import { canBlendedLearning, isTeamLead, type BlendedLearningAccess } from "@/lib/blended-learning-access";
import { requireBlendedLearningPage, requireNumericPageId } from "@/lib/blended-learning-guard";
import { draftNotesToHtml } from "@/lib/blended-learning-draft-notes";
import { getDraftForReview, getDraftStatus, type DraftForReview } from "@/lib/blended-learning-drafts";
import { describeSession, formatCalendarDate, shortProgramName } from "@/lib/blended-learning-format";
import { getMenteeDetail, type HistoryEntry, type MenteeDetail } from "@/lib/blended-learning-mentee-detail";
import { listMentees } from "@/lib/blended-learning-mentees";
import { menteeGroup, type MenteeGroup } from "@/lib/blended-learning-talk-to-first";
import { loadBlendedLogTestInsight, type BlendedLogTestInsightState } from "@/lib/blended-learning-test-insights";
import { getTodayIST } from "@/lib/curriculum-date-helpers";
import { loadDashboardChrome } from "@/lib/dashboard-chrome";

import { BlendedPageShell } from "../../../BlendedPageShell";
import { ExternalLink } from "../../../ExternalLink";
import { myStudentsHref } from "../../../SectionTabs";
import { LogEntryForm, type ReviewDraft } from "./LogEntryForm";

// Log a Conversation or an Attempt for one Mentee. Only a Mentor logs, for
// their own Mentees; Blended Learning Admins (view only) and read-only users
// are sent back to the detail page. A Mentee with a ready
// Conversation Draft gets the same form, prefilled from the draft for review.
// While a draft is being drafted (or has failed) the form stays, with the
// draft's progress in place of the recording upload; once it is ready the page
// refreshes and the form opens again, prefilled.

// The form's prefill: the drafted notes become editor HTML.
function toReviewDraft(draft: DraftForReview): ReviewDraft {
  return {
    id: draft.id,
    occurredOn: draft.occurredOn,
    mode: draft.mode,
    spokeWith: draft.spokeWith,
    durationMinutes: draft.durationMinutes,
    summary: draft.summary,
    actionItems: draft.actionItems,
    notesHtml: draftNotesToHtml(draft.notes),
  };
}

// The open draft as the form takes it: a ready one prefilled for review,
// anything else pending with its retry offer.
async function loadOpenDraft(access: BlendedLearningAccess, mentee: MenteeDetail) {
  const open = mentee.openDraft;
  if (!open) return { draft: null, pendingDraft: null };
  if (open.state === "ready") {
    const ready = await getDraftForReview(access, mentee.studentId);
    return { draft: ready ? toReviewDraft(ready) : null, pendingDraft: null };
  }
  const status = await getDraftStatus(access, open.id);
  return { draft: null, pendingDraft: { id: open.id, state: open.state, retryOffered: status?.retryOffered ?? false } };
}

// The Mentee's group on the Mentor's Student list as the form opens, from
// the list's own read; null when the list has no row for them.
async function currentListGroup(
  access: BlendedLearningAccess,
  studentId: number,
  today: string
): Promise<MenteeGroup | null> {
  const list = await listMentees({ access, studentId, today });
  const row = [...list.talkToFirst, ...list.everyoneElse][0];
  return row ? menteeGroup(row.reasons) : null;
}

type Conversation = Extract<HistoryEntry, { kind: "conversation" }>;
type ProfileDocHistoryEntry = Extract<HistoryEntry, { kind: "profile_doc" }>;

// The latest earlier conversation: one logged in the app, or the Profile
// Doc's latest entry when that is newer (as before the first one here).
function lastConversation(mentee: MenteeDetail): Conversation | ProfileDocHistoryEntry | null {
  return (
    mentee.history.find(
      (entry): entry is Conversation | ProfileDocHistoryEntry => entry.kind === "conversation" || entry.kind === "profile_doc"
    ) ?? null
  );
}

function ProfileDocSummary({ entry }: { entry: ProfileDocHistoryEntry }) {
  return (
    <>
      <p className="text-sm font-bold text-text-primary">{formatCalendarDate(entry.occurredOn)}</p>
      <p className="text-xs text-text-secondary">From Profile Doc</p>
      {entry.summary && <p className="whitespace-pre-line break-words text-sm text-text-primary">{entry.summary}</p>}
      {entry.profileDocUrl && (
        <ExternalLink href={entry.profileDocUrl} icon={FileText}>
          Open Profile Doc
        </ExternalLink>
      )}
    </>
  );
}

function LastConversationPanel({ conversation }: { conversation: Conversation | ProfileDocHistoryEntry | null }) {
  return (
    <section aria-label="Last Conversation">
      <Card elevation="sm" className="space-y-2 p-4">
        <h3 className="text-xs font-bold uppercase tracking-wide text-text-muted">Last Conversation</h3>
        {conversation?.kind === "profile_doc" && <ProfileDocSummary entry={conversation} />}
        {conversation?.kind === "conversation" && (
          <>
            <p className="text-sm font-bold text-text-primary">{formatCalendarDate(conversation.occurredOn)}</p>
            <p className="text-xs text-text-secondary">{describeSession(conversation)}</p>
            <p className="whitespace-pre-line break-words text-sm text-text-primary">{conversation.summary}</p>
          </>
        )}
        {!conversation && <p className="text-sm text-text-secondary">No earlier Conversation. This will be the first one.</p>}
      </Card>
    </section>
  );
}

// A failure loading Test Insights must never break logging: hide the card and
// log only the error name.
async function loadTestInsightForLog(studentId: number): Promise<BlendedLogTestInsightState> {
  try {
    return await loadBlendedLogTestInsight(studentId);
  } catch (error) {
    console.error("Failed to load Blended Learning Test Insight:", error instanceof Error ? error.name : "unknown");
    return { available: false };
  }
}

export default async function LogEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requireBlendedLearningPage("view_student");
  const id = await requireNumericPageId(params);
  if (!canBlendedLearning(access, "log")) redirect(`/blended-learning/students/${id}`);

  const mentee = await getMenteeDetail(access, Number(id));
  if (!mentee) notFound();
  // A supervisor reads a supervised Mentor's Mentee but never logs for them.
  if (mentee.viewOnly) redirect(`/blended-learning/students/${id}`);

  const firstName = mentee.name.split(" ")[0] || mentee.name;
  const program = mentee.programName && shortProgramName(mentee.programName);
  const subtitle = [mentee.name, mentee.grade !== null ? `Grade ${mentee.grade}` : null, program]
    .filter(Boolean)
    .join(" · ");
  const today = getTodayIST();
  const [{ draft, pendingDraft }, listGroup, chrome, testInsight] = await Promise.all([
    loadOpenDraft(access, mentee),
    currentListGroup(access, mentee.studentId, today),
    loadDashboardChrome(access),
    loadTestInsightForLog(mentee.studentId),
  ]);

  return (
    <BlendedPageShell access={access} chrome={chrome} className="space-y-4">
      <Link
        href={`/blended-learning/students/${mentee.studentId}`}
        className="-ml-1 inline-flex min-h-11 items-center gap-1.5 rounded text-sm font-bold text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        {`Back to ${mentee.name}`}
      </Link>
      {/* A new key once the draft is ready, so the form opens prefilled. */}
      <LogEntryForm
        key={draft ? `review-${draft.id}` : "entry"}
        studentId={mentee.studentId}
        name={mentee.name}
        firstName={firstName}
        subtitle={subtitle}
        today={today}
        listGroup={listGroup}
        lastConversationPanel={<LastConversationPanel conversation={lastConversation(mentee)} />}
        openActionItems={mentee.openActionItems}
        hasOpenDraft={mentee.openDraft !== null}
        screener={{ hasLink: mentee.screenerUrl !== null, feedbackDue: mentee.screenerFeedbackDue }}
        draft={draft}
        pendingDraft={pendingDraft}
        testInsight={testInsight}
        studentsHref={myStudentsHref(isTeamLead(access))}
        canManageDraft={canBlendedLearning(access, "manage_draft")}
      />
    </BlendedPageShell>
  );
}
