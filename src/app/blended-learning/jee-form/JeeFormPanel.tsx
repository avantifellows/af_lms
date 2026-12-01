"use client";

import { CheckCircle2, Flag } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ExamRecordHistorySection } from "@/components/exams/ExamRecordHistorySection";
import { Button } from "@/components/ui";
import { formatCalendarDate } from "@/lib/blended-learning-format";
import { formatSessionsApplied } from "@/lib/competitive-exams";
import {
  jeeFormReasonLabel,
  type JeeFormUpdate,
  type JeeFormView,
  type JeeReminderItem,
} from "@/lib/blended-learning-jee-form-input";

import { JeeConfirmationSlots } from "./JeeConfirmationSlots";
import { JeeFormEditor } from "./JeeFormEditor";
import { JeePasswordReveal } from "./JeePassword";
import { RecordedOn, updateSummary } from "./jeeFormDisplay";

// An open row of the JEE Form tab. A recorder (the Mentor, not read-only)
// gets the Filled / Not filled form straight away, prefilled from what is
// saved; after saving, what was saved shows with "Change status" and live
// per-session confirmation upload slots. Anyone else (a Blended Learning
// Admin, LMS admin, or read-only account) sees what is saved, view only,
// with read-only confirmation links and the shared exam-record History.

// One label/value row of a saved status.
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-xs font-bold uppercase tracking-wide text-text-muted sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-text-primary">{children}</dd>
    </div>
  );
}

function ReminderItems({ items }: { items: JeeReminderItem[] }) {
  if (items.length === 0) return null;
  return (
    <Row label="Reminder">
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-x-2">
            <span className={item.status === "done" ? "text-text-muted line-through" : ""}>{item.text}</span>
            {item.status === "done" ? (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-success">
                <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                Done
              </span>
            ) : (
              <span className="text-xs font-bold text-accent">Open</span>
            )}
          </li>
        ))}
      </ul>
    </Row>
  );
}

function SavedFilled({
  studentId,
  update,
  form,
  canRecord,
  canReveal,
  onFormUpdated,
}: {
  studentId: number;
  update: JeeFormUpdate;
  form: JeeFormView;
  canRecord: boolean;
  canReveal: boolean;
  onFormUpdated: (next: JeeFormView) => void;
}) {
  return (
    <>
      <Row label="Application number">
        <span className="font-mono">{update.applicationNumber}</span>
      </Row>
      <Row label="Sessions applied">
        {form.sessionsApplied.length > 0 ? (
          formatSessionsApplied(form.sessionsApplied)
        ) : (
          <span className="text-text-secondary">Not recorded</span>
        )}
      </Row>
      <Row label="Exam portal password">
        {form.passwordSaved ? (
          <span className="inline-flex flex-wrap items-center gap-x-3">
            <span>Saved</span>
            <JeePasswordReveal studentId={studentId} canReveal={canReveal} />
          </span>
        ) : (
          <span className="text-text-secondary">Not saved</span>
        )}
      </Row>
      {form.acknowledgementsAvailable && (
        <Row label="Confirmation pages">
          <JeeConfirmationSlots
            studentId={studentId}
            sessionsApplied={form.sessionsApplied}
            acknowledgements={form.acknowledgements}
            canEdit={canRecord}
            onFormUpdated={onFormUpdated}
          />
        </Row>
      )}
    </>
  );
}

function SavedNotFilled({ update }: { update: JeeFormUpdate }) {
  return (
    <>
      <Row label="Reasons">
        <ul aria-label="Reasons" className="flex flex-wrap gap-1.5">
          {update.reasons.map((reason) => (
            <li key={reason} className="rounded-md bg-bg-card-alt px-2 py-0.5 text-sm text-text-primary">
              {jeeFormReasonLabel(reason)}
            </li>
          ))}
        </ul>
      </Row>
      {update.details && (
        <Row label="Details">
          <p className="whitespace-pre-line">{update.details}</p>
        </Row>
      )}
    </>
  );
}

function SavedStatus({
  studentId,
  form,
  canRecord,
  canReveal,
  onFormUpdated,
}: {
  studentId: number;
  form: JeeFormView;
  canRecord: boolean;
  canReveal: boolean;
  onFormUpdated: (next: JeeFormView) => void;
}) {
  const { current } = form;
  if (!current) {
    const showExistingSlots =
      form.acknowledgementsAvailable &&
      (form.sessionsApplied.length > 0 || form.acknowledgements.length > 0);
    return (
      <div className="space-y-3">
        <p className="text-sm text-text-secondary">Not recorded yet.</p>
        {showExistingSlots && (
          <dl className="space-y-3">
            <Row label="Confirmation pages">
              <JeeConfirmationSlots
                studentId={studentId}
                sessionsApplied={form.sessionsApplied}
                acknowledgements={form.acknowledgements}
                canEdit={canRecord}
                onFormUpdated={onFormUpdated}
              />
            </Row>
          </dl>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <dl className="space-y-3">
        {current.status === "filled" ? (
          <SavedFilled
            studentId={studentId}
            update={current}
            form={form}
            canRecord={canRecord}
            canReveal={canReveal}
            onFormUpdated={onFormUpdated}
          />
        ) : (
          <>
            <SavedNotFilled update={current} />
            {form.acknowledgementsAvailable && form.acknowledgements.length > 0 && (
              <Row label="Confirmation pages">
                <JeeConfirmationSlots
                  studentId={studentId}
                  sessionsApplied={form.sessionsApplied}
                  acknowledgements={form.acknowledgements}
                  canEdit={canRecord}
                  onFormUpdated={onFormUpdated}
                />
              </Row>
            )}
          </>
        )}
        <ReminderItems items={form.reminderItems} />
      </dl>
      {current.flagRaised && (
        <p className="flex items-center gap-2 rounded-lg border-l-4 border-warning-border bg-warning-bg px-3 py-2 text-sm font-bold text-warning-text">
          <Flag aria-hidden="true" className="h-4 w-4 shrink-0" />
          Flagged to the program team
        </p>
      )}
      <RecordedOn current={current} />
    </div>
  );
}

function EarlierUpdates({ updates }: { updates: JeeFormUpdate[] }) {
  if (updates.length === 0) return null;
  return (
    <details className="text-sm">
      <summary className="inline-flex min-h-11 cursor-pointer items-center font-bold text-text-secondary hover:text-text-primary">
        Earlier updates ({updates.length})
      </summary>
      <ol className="mt-1 space-y-1.5 border-l-2 border-border pl-3">
        {updates.map((update) => (
          <li key={update.id} className="break-words text-text-secondary">
            <span className="font-mono">{formatCalendarDate(update.recordedOn)}</span>
            {" · "}
            {updateSummary(update)}
          </li>
        ))}
      </ol>
    </details>
  );
}

function SavedView({
  studentId,
  form,
  saved,
  canRecord,
  canReveal,
  onChange,
  onFormUpdated,
}: {
  studentId: number;
  form: JeeFormView;
  saved: boolean;
  canRecord: boolean;
  canReveal: boolean;
  onChange: (() => void) | null;
  onFormUpdated: (next: JeeFormView) => void;
}) {
  return (
    <div className="space-y-3">
      {saved && (
        <p role="status" className="flex items-center gap-1.5 text-sm font-bold text-success">
          <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
          Saved
        </p>
      )}
      <SavedStatus
        studentId={studentId}
        form={form}
        canRecord={canRecord}
        canReveal={canReveal}
        onFormUpdated={onFormUpdated}
      />
      {onChange ? (
        <Button type="button" variant="secondary" size="md" onClick={onChange}>
          Change status
        </Button>
      ) : (
        <Button type="button" variant="secondary" size="md" disabled title="View only">
          {form.current ? "Change status" : "Record status"}
        </Button>
      )}
    </div>
  );
}

export function JeeFormPanel({
  studentId,
  form,
  canRecord,
  canReveal,
  onSaved,
  onClose,
}: {
  studentId: number;
  form: JeeFormView;
  canRecord: boolean;
  canReveal: boolean;
  onSaved: (form: JeeFormView) => void;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(canRecord);
  const [saved, setSaved] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  function handleSaved(next: JeeFormView) {
    onSaved(next);
    setEditing(false);
    setSaved(true);
  }

  return (
    <div className="space-y-4">
      {editing ? (
        <JeeFormEditor
          studentId={studentId}
          form={form}
          onCancel={onClose}
          onSaved={handleSaved}
          onFormUpdated={onSaved}
        />
      ) : (
        <SavedView
          studentId={studentId}
          form={form}
          saved={saved}
          canRecord={canRecord}
          canReveal={canReveal}
          onChange={canRecord ? () => setEditing(true) : null}
          onFormUpdated={onSaved}
        />
      )}
      <EarlierUpdates updates={form.earlier} />
      {form.history.available && (
        <ExamRecordHistorySection
          entries={form.history.entries}
          examNamesById={form.history.examNamesById}
          truncated={form.history.truncated}
          open={historyOpen}
          onToggle={() => setHistoryOpen((open) => !open)}
        />
      )}
    </div>
  );
}
