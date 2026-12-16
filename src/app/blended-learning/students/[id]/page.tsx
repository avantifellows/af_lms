import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ClipboardList, FileText } from "lucide-react";

import { Badge, Button, Card } from "@/components/ui";
import { canBlendedLearning, isTeamLead, type BlendedLearningAccess } from "@/lib/blended-learning-access";
import { requireBlendedLearningPage, requireNumericPageId } from "@/lib/blended-learning-guard";
import { getDraftStatus } from "@/lib/blended-learning-drafts";
import { getJeeFormLine } from "@/lib/blended-learning-jee-form";
import type { JeeFormLineView } from "@/lib/blended-learning-jee-form-input";
import { describeSession, formatCalendarDate, shortProgramName } from "@/lib/blended-learning-format";
import {
  getMenteeDetail,
  type ActionItem,
  type HistoryEntry,
  type MenteeDetail,
  type MentorFlag,
  type ScreenerFeedback,
} from "@/lib/blended-learning-mentee-detail";
import { loadDashboardChrome } from "@/lib/dashboard-chrome";

import { BlendedPageShell } from "../../BlendedPageShell";
import { ExternalLink } from "../../ExternalLink";
import { myStudentsHref } from "../../SectionTabs";
import { ViewOnlyNotice } from "../../ViewOnlyNotice";
import { ACTION_ITEM_ROW_CLASSES, ActionItemMeta, OwnerPill } from "./ActionItemMeta";
import { ConversationNotes } from "./ConversationNotes";
import { ConversationPhotos } from "./ConversationPhotos";
import { ConversationRecording } from "./ConversationRecording";
import { ConversationTestInsight } from "./ConversationTestInsight";
import { DraftStatus } from "./DraftStatus";
import { FLAG_HISTORY } from "./flagRecipients";
import { JeeFormStatusLine, JeeTabLink } from "./JeeFormStatusLine";
import { SCREENER_QUESTIONS } from "./screenerQuestions";

// One Mentee, in one column as wide as the log page's: name, profile line,
// contact and links, any open Conversation Draft (polled while drafting), the
// Open Action Items (the Profile Doc's among them), then the newest-first
// history, where the Profile Doc's latest entry sits at its date. Notes and
// photos load on demand from their API routes.
// Admins and read-only Mentors see the same page, view only: the log button
// and the draft's controls stay in place, disabled. A team lead on a
// reportee's Mentee gets none of them: the View only notice says why. Open Action Items are
// ticked done from the log page. Only Blended Learning Admins (read-only too)
// can play a saved Call Recording or read its transcript. A Conversation
// that used the Screener says so, with the Student's one Screener Feedback
// on the Conversation that gave it. A line under the Open Action Items shows
// the JEE form status and links to the Student's row in the JEE Form tab,
// where the Mentor records it (others only view it there); so does the "JEE
// Form Filling (Reminder)" item, which is never ticked by hand.

type Conversation = Extract<HistoryEntry, { kind: "conversation" }>;
type ProfileDocHistoryEntry = Extract<HistoryEntry, { kind: "profile_doc" }>;

function profileMeta(mentee: MenteeDetail): string[] {
  const program = mentee.programName && shortProgramName(mentee.programName);
  return [mentee.grade === null ? null : `Grade ${mentee.grade}`, program, mentee.gender].filter(
    (part): part is string => Boolean(part)
  );
}

function MetaLine({ parts }: { parts: string[] }) {
  if (parts.length === 0) return null;
  return (
    <p className="mt-1 flex flex-wrap gap-x-1.5 text-sm text-text-secondary sm:text-base">
      {parts.map((part, index) => (
        <span key={part} className="flex gap-x-1.5">
          {index > 0 && <span aria-hidden="true">·</span>}
          <span>{part}</span>
        </span>
      ))}
    </p>
  );
}

// The Student's own numbers, as a smaller line under the profile line.
function ContactLine({ phone, whatsappPhone }: { phone: string | null; whatsappPhone: string | null }) {
  return (
    <section aria-label="Contact" className="flex flex-wrap items-center gap-x-4 text-sm text-text-secondary">
      {phone ? (
        <a
          href={`tel:${phone}`}
          className="inline-flex min-h-11 items-center font-mono text-text-primary underline-offset-4 hover:text-accent hover:underline sm:min-h-8"
        >
          {phone}
        </a>
      ) : (
        <p className="py-1.5">No contact number</p>
      )}
      {whatsappPhone && <p className="font-mono">WhatsApp {whatsappPhone}</p>}
    </section>
  );
}

function ProfileLinks({ mentee }: { mentee: MenteeDetail }) {
  if (!mentee.profileDocUrl && !mentee.screenerUrl) return null;
  return (
    <div className="flex flex-wrap gap-x-6">
      {mentee.profileDocUrl && (
        <ExternalLink href={mentee.profileDocUrl} icon={FileText}>
          Profile doc
        </ExternalLink>
      )}
      {mentee.screenerUrl && (
        <ExternalLink href={mentee.screenerUrl} icon={ClipboardList}>
          Screener form
        </ExternalLink>
      )}
    </div>
  );
}

// The page heading: name, profile line, contact and links, with the way to
// log beside it (below it on a phone); disabled for an admin or a read-only
// Mentor, and left out for a team lead on a reportee's Mentee (viewOnly).
function Profile({ mentee, canLog }: { mentee: MenteeDetail; canLog: boolean }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="break-words text-2xl font-bold text-text-primary sm:text-3xl">{mentee.name}</h1>
        <MetaLine parts={profileMeta(mentee)} />
        <ContactLine phone={mentee.phone} whatsappPhone={mentee.whatsappPhone} />
        <ProfileLinks mentee={mentee} />
      </div>
      {canLog ? (
        <Link
          href={`/blended-learning/students/${mentee.studentId}/log`}
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-5 text-sm font-bold text-text-on-accent shadow-sm hover:bg-accent-hover"
        >
          Log conversation
        </Link>
      ) : (
        !mentee.viewOnly && (
          <Button type="button" disabled title="View only" className="px-5">
            Log conversation
          </Button>
        )
      )}
    </div>
  );
}

// A labelled block inside a history entry: SUMMARY, ACTION ITEMS and so on.
function EntrySection({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h4 className="text-xs font-bold uppercase tracking-wide text-text-secondary">{label}</h4>
      {children}
    </div>
  );
}

function EntryHeader({ date, meta, chips }: { date: string; meta: string; chips: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      <div className="min-w-0">
        <h3 className="text-base font-bold text-text-primary sm:text-lg">{formatCalendarDate(date)}</h3>
        <p className="text-sm text-text-secondary">{meta}</p>
      </div>
      {chips}
    </header>
  );
}

function FlagChips({ flags }: { flags: MentorFlag[] }) {
  if (flags.length === 0) return null;
  return (
    <ul aria-label="Mentor Flags" className="flex flex-wrap gap-1.5">
      {flags.map((flag) => (
        <li key={flag.recipient}>
          <Badge variant={flag.recipient === "emotional_wellbeing" ? "danger" : "warning"}>
            {FLAG_HISTORY[flag.recipient].chip}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

// A Common Action Item the Conversation ticked done carries the "From
// program" tag under its text.
function ActionItemRow({ item }: { item: ActionItem }) {
  const done = item.status === "done";
  return (
    <li className="grid grid-cols-[4rem_minmax(0,1fr)] items-baseline gap-x-2.5 gap-y-0.5 text-sm sm:grid-cols-[4rem_minmax(0,1fr)_auto]">
      <OwnerPill owner={item.owner} />
      <span className="min-w-0 break-words">
        <span className={done ? "text-text-muted line-through" : "text-text-primary"}>{item.text}</span>
        {item.source === "common" && <ActionItemMeta source="common" />}
      </span>
      <span className={`col-start-2 text-xs font-bold sm:col-start-auto ${done ? "text-success" : "text-accent"}`}>
        {done ? "Done" : "Open"}
      </span>
    </li>
  );
}

function ActionItems({ items }: { items: ActionItem[] }) {
  return (
    <EntrySection label="Action items">
      {items.length === 0 ? (
        <p className="text-sm text-text-secondary">None agreed.</p>
      ) : (
        <ul aria-label="Action Items" className="space-y-2">
          {items.map((item) => (
            <ActionItemRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </EntrySection>
  );
}

// Each flag's comment, under "Flag note for …". Flags without one show only
// their header chip.
function FlagNotes({ flags }: { flags: MentorFlag[] }) {
  return flags
    .filter((flag) => flag.comment)
    .map((flag) => (
      <EntrySection key={flag.recipient} label={FLAG_HISTORY[flag.recipient].noteLabel}>
        <p className="whitespace-pre-line break-words text-sm text-text-primary">{flag.comment}</p>
      </EntrySection>
    ));
}

// "Screener form used", and the two ratings where they were given.
function ScreenerUsed({ feedback }: { feedback: ScreenerFeedback | null }) {
  return (
    <EntrySection label="Screener">
      <p className="flex items-center gap-1.5 text-sm text-text-primary">
        <ClipboardList aria-hidden="true" className="h-4 w-4 shrink-0 text-text-muted" />
        Screener form used
      </p>
      {feedback && (
        <dl className="space-y-2 sm:max-w-2xl">
          {SCREENER_QUESTIONS.map(({ key, question }) => (
            <div key={key} className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 text-sm">
              <dt className="min-w-0 text-text-secondary">{question}</dt>
              <dd className="text-right font-mono font-bold text-text-primary">{`${feedback[key]} / 5`}</dd>
            </div>
          ))}
        </dl>
      )}
    </EntrySection>
  );
}

function ConversationMedia({ entry, canPlayRecording }: { entry: Conversation; canPlayRecording: boolean }) {
  return (
    <>
      {entry.hasNotes && <ConversationNotes conversationId={entry.id} />}
      {canPlayRecording && (entry.hasRecording || entry.hasTranscript) && (
        <ConversationRecording
          conversationId={entry.id}
          hasRecording={entry.hasRecording}
          hasTranscript={entry.hasTranscript}
        />
      )}
    </>
  );
}

function ConversationEntry({
  studentId,
  entry,
  canPlayRecording,
}: {
  studentId: number;
  entry: Conversation;
  canPlayRecording: boolean;
}) {
  return (
    <>
      <EntryHeader date={entry.occurredOn} meta={describeSession(entry)} chips={<FlagChips flags={entry.flags} />} />
      <div className="mt-4 space-y-4">
        <EntrySection label="Summary">
          <p className="whitespace-pre-line break-words text-sm text-text-primary">{entry.summary}</p>
        </EntrySection>
        <ActionItems items={entry.actionItems} />
        {entry.testInsight && (
          <ConversationTestInsight
            studentId={studentId}
            conversationId={entry.id}
            testInsight={entry.testInsight}
          />
        )}
        {entry.photoCount > 0 && (
          <EntrySection label="Photos">
            <ConversationPhotos conversationId={entry.id} count={entry.photoCount} />
          </EntrySection>
        )}
        <FlagNotes flags={entry.flags} />
        {entry.screenerUsed && <ScreenerUsed feedback={entry.screenerFeedback} />}
      </div>
      <div className="mt-2">
        <ConversationMedia entry={entry} canPlayRecording={canPlayRecording} />
      </div>
    </>
  );
}

// The Profile Doc's latest entry, laid out as a Conversation: its summary
// as the write-up and its action items with their status.
function ProfileDocEntry({ entry }: { entry: ProfileDocHistoryEntry }) {
  return (
    <>
      <EntryHeader date={entry.occurredOn} meta="From Profile Doc" chips={null} />
      <div className="mt-4 space-y-4">
        {entry.summary && (
          <EntrySection label="Summary">
            <p className="whitespace-pre-line break-words text-sm text-text-primary">{entry.summary}</p>
          </EntrySection>
        )}
        <ActionItems items={entry.actionItems} />
        {entry.profileDocUrl && (
          <ExternalLink href={entry.profileDocUrl} icon={FileText}>
            Open Profile Doc
          </ExternalLink>
        )}
      </div>
    </>
  );
}

function AttemptEntry({ entry }: { entry: Extract<HistoryEntry, { kind: "attempt" }> }) {
  return (
    <>
      <EntryHeader date={entry.occurredOn} meta="Attempt" chips={<Badge variant="danger">Unreachable</Badge>} />
      {entry.note && <p className="mt-2 break-words text-sm text-text-primary">{entry.note}</p>}
    </>
  );
}

// Styled as the log page's Open Action Items panel.
function OpenActionItems({
  studentId,
  items,
  jeeLink,
}: {
  studentId: number;
  items: MenteeDetail["openActionItems"];
  // The JEE reminder's link label: Fill for the Mentor, View for anyone else.
  jeeLink: "Fill in JEE tab" | "View in JEE tab";
}) {
  return (
    <section aria-label="Open Action Items">
      <Card elevation="sm" className="space-y-2 p-4">
        <h2 className="text-xs font-bold uppercase tracking-wide text-text-muted">Open Action Items</h2>
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className={`${ACTION_ITEM_ROW_CLASSES} text-sm text-text-primary`}>
              <OwnerPill owner={item.owner} />
              <span className="min-w-0 break-words">
                {item.text}
                <ActionItemMeta agreedOn={item.agreedOn} source={item.source} />
                {item.jeeReminder && <JeeTabLink studentId={studentId}>{jeeLink}</JeeTabLink>}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

function EmptyHistory({ canLog }: { canLog: boolean }) {
  return (
    <Card elevation="sm" className="p-6 text-center sm:p-8">
      <p className="text-sm font-bold text-text-primary">No conversations yet</p>
      {canLog && <p className="mt-1 text-sm text-text-secondary">Log the first one to start this student&apos;s history.</p>}
    </Card>
  );
}

function HistoryArticle({
  studentId,
  entry,
  canPlayRecording,
}: {
  studentId: number;
  entry: HistoryEntry;
  canPlayRecording: boolean;
}) {
  if (entry.kind === "attempt") return <AttemptEntry entry={entry} />;
  if (entry.kind === "profile_doc") return <ProfileDocEntry entry={entry} />;
  return <ConversationEntry studentId={studentId} entry={entry} canPlayRecording={canPlayRecording} />;
}

// Conversations count only those logged in the app: never Attempts or the
// Profile Doc entry.
function History({
  studentId,
  history,
  canPlayRecording,
  canLog,
}: {
  studentId: number;
  history: HistoryEntry[];
  canPlayRecording: boolean;
  canLog: boolean;
}) {
  const conversations = history.filter((entry) => entry.kind === "conversation").length;
  return (
    <section aria-label="History" className="space-y-3">
      <h2 className="text-lg font-bold text-text-primary sm:text-xl">Conversations in app ({conversations})</h2>
      {history.length === 0 ? (
        <EmptyHistory canLog={canLog} />
      ) : (
        <ol className="space-y-3">
          {history.map((entry) => (
            <li key={`${entry.kind}-${entry.id}`}>
              <article className="rounded-lg border border-border bg-bg-card p-4 shadow-sm sm:p-6">
                <HistoryArticle studentId={studentId} entry={entry} canPlayRecording={canPlayRecording} />
              </article>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// Where an admin came from, passed on the link as `?from=`; only known
// origins count. Without one, an admin came from the Mentor's list.
const BACK_ORIGINS = ["flags"] as const;
type BackOrigin = (typeof BACK_ORIGINS)[number];

function backOrigin(from: string | string[] | undefined): BackOrigin | null {
  const value = Array.isArray(from) ? from[0] : from;
  return BACK_ORIGINS.find((origin) => origin === value) ?? null;
}

// Back to the Flags tab when they came from it; otherwise a Mentor goes back
// to their own list (a team lead to their My Students tab), and a team lead
// on a reportee's Mentee and an admin to the Student's Mentor's list.
function backLink(access: BlendedLearningAccess, mentee: MenteeDetail, from: BackOrigin | null) {
  if (from === "flags") return { href: "/blended-learning?tab=flags", label: "Back to flags" };
  if (access.kind === "mentor" && !mentee.viewOnly) {
    return { href: myStudentsHref(isTeamLead(access)), label: "Back to students" };
  }
  return {
    href: `/blended-learning/mentors/${mentee.mentor.userId}`,
    label: `Back to ${mentee.mentor.firstName}'s students`,
  };
}

// The JEE form status line's data. The page still renders without it (the
// line says it can't be shown), e.g. on a database without the JEE form
// migration.
async function loadJeeForm(access: BlendedLearningAccess, studentId: number): Promise<JeeFormLineView | null> {
  try {
    return await getJeeFormLine(access, studentId);
  } catch (error) {
    console.error("Failed to load the JEE form status:", error instanceof Error ? error.name : "unknown");
    return null;
  }
}

export default async function MenteeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ from?: string | string[] }>;
}) {
  const access = await requireBlendedLearningPage("view_student");
  const mentee = await getMenteeDetail(access, Number(await requireNumericPageId(params)));
  if (!mentee) notFound();
  const [draftStatus, chrome, query] = await Promise.all([
    mentee.openDraft ? getDraftStatus(access, mentee.openDraft.id) : null,
    loadDashboardChrome(access),
    searchParams,
  ]);
  // A supervised Mentor's Mentee is view only: no logging or draft changes,
  // and only the JEE status (getJeeFormLine reads the status alone in view
  // only scope); recording and revealing stay full scope.
  const canLog = !mentee.viewOnly && canBlendedLearning(access, "log");
  const canRecordJee = !mentee.viewOnly && canBlendedLearning(access, "record_jee_form");
  const jeeForm = await loadJeeForm(access, mentee.studentId);
  const back = backLink(access, mentee, backOrigin(query?.from));

  return (
    <BlendedPageShell access={access} chrome={chrome} className="space-y-6">
      <Link
        href={back.href}
        className="-ml-1 inline-flex min-h-11 items-center gap-1 rounded text-sm font-bold text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
      >
        <span aria-hidden="true">←</span> {back.label}
      </Link>
      {mentee.viewOnly && <ViewOnlyNotice mentorName={mentee.mentor.firstName} students="this student" />}
      <Profile mentee={mentee} canLog={canLog} />
      {mentee.openDraft && (
        <DraftStatus
          key={mentee.openDraft.id}
          draftId={mentee.openDraft.id}
          initialState={mentee.openDraft.state}
          initialRetryOffered={draftStatus?.retryOffered ?? false}
          canManage={!mentee.viewOnly && canBlendedLearning(access, "manage_draft")}
          reviewHref={canLog ? `/blended-learning/students/${mentee.studentId}/log` : null}
          hideActions={mentee.viewOnly}
        />
      )}
      {mentee.openActionItems.length > 0 && (
        <OpenActionItems
          studentId={mentee.studentId}
          items={mentee.openActionItems}
          jeeLink={canRecordJee ? "Fill in JEE tab" : "View in JEE tab"}
        />
      )}
      <JeeFormStatusLine studentId={mentee.studentId} form={jeeForm} canRecord={canRecordJee} />
      <History
        studentId={mentee.studentId}
        history={mentee.history}
        canPlayRecording={canBlendedLearning(access, "play_recording")}
        canLog={canLog}
      />
    </BlendedPageShell>
  );
}
