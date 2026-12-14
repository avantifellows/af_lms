"use client";

// The `/admin/nvs-exams` screen (#613, PRD §7): every NVS Exam of the year,
// hidden ones included, in list order, with its registration dates, status,
// *In To record* switch and visibility, and the summary counts above them.
// Window state and effective *In To record* come from the server for its IST
// `today` (`GET /api/admin/nvs-exams`); the screen only counts and words them.
// An Admin's changes go to `PATCH /api/admin/nvs-exams/[id]`, which answers
// the changed exam: only its row is replaced, so two rows saving at once both
// keep their answers, and the summary is counted again from the rows. Add exam
// goes to `POST /api/admin/nvs-exams`, which answers the whole list read
// fresh, so the rows, the summary and the exams still offered are current.
import { useCallback, useState, type ChangeEvent, type FocusEvent, type FormEvent, type KeyboardEvent } from "react";

import { formatShortExamDate } from "@/components/exam-data/exam-dates";
import NotLoaded from "@/components/NotLoaded";
import { Badge, Button, Card, FormLabel, Input, Select } from "@/components/ui";
import { useJsonLoad } from "@/hooks/use-json-load";
import {
  isRegistrationDate,
  isValidRegistrationWindow,
  NVS_EXAM_PREPARING_FOR,
  type NvsExamWindow,
} from "@/lib/nvs-exam-rules";
import type {
  NvsExamAddableExam,
  NvsExamAddRequest,
  NvsExamAdminChangeResponse,
  NvsExamAdminExam,
  NvsExamAdminResponse,
} from "@/types/exam-data";

/** Effective *In To record* as the screen shows it: a hidden exam's switch is always off. */
const isOn = (exam: NvsExamAdminExam) => exam.visible && exam.inToRecord;

/** One change an Admin sends: both dates, visibility, or the *In To record* switch. */
type NvsExamChange = NvsExamWindow | { visible: boolean } | { inToRecord: boolean };

/** What a save tells its row: done, or not, with the server's words when the change was half saved. */
type SaveResult = { ok: true } | { ok: false; message: string | null };

/** The list with one exam put in place of the row it was. */
const withExam = (data: NvsExamAdminResponse, exam: NvsExamAdminExam): NvsExamAdminResponse => ({
  ...data,
  exams: data.exams.map((current) => (current.id === exam.id ? exam : current)),
});

/** The message of a change the server half saved (`datesSaved`), else null. */
async function halfSavedMessage(response: Response): Promise<string | null> {
  const body = await response.json().catch(() => null);
  return body?.datesSaved === true && typeof body.error === "string" ? body.error : null;
}

function useNvsExams() {
  const { state, retry, refresh, update } = useJsonLoad<NvsExamAdminResponse>("/api/admin/nvs-exams", { noStore: true });

  /**
   * Sends one change. The answer is that exam as stored, and only its row is
   * replaced, so saves of different rows that overlap never undo each other.
   * A change the server half saved reloads the list, so the screen shows
   * what is stored.
   */
  const save = useCallback(
    async (id: number, change: NvsExamChange): Promise<SaveResult> => {
      try {
        const response = await fetch(`/api/admin/nvs-exams/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(change),
        });
        if (!response.ok) {
          const message = await halfSavedMessage(response);
          if (message) refresh();
          return { ok: false, message };
        }
        const { exam } = (await response.json()) as NvsExamAdminChangeResponse;
        update((data) => withExam(data, exam));
        return { ok: true };
      } catch {
        return { ok: false, message: null };
      }
    },
    [refresh, update],
  );

  /** Adds one exam; on success the answer (the whole list) replaces what is shown. Else the refusal to show. */
  const add = useCallback(
    async (request: NvsExamAddRequest): Promise<{ ok: true } | { ok: false; error: string | null }> => {
      try {
        const response = await fetch("/api/admin/nvs-exams", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) {
          const error = data && typeof data.error === "string" ? data.error : null;
          return { ok: false, error };
        }
        update(() => data as NvsExamAdminResponse);
        return { ok: true };
      } catch {
        return { ok: false, error: null };
      }
    },
    [update],
  );

  return { state, retry, save, add };
}

/**
 * The summary: how many exams are in each window state (every exam, hidden
 * included, falls in exactly one) and how many are effectively *In To record*.
 */
function Summary({ exams }: { exams: NvsExamAdminExam[] }) {
  const count = (state: NvsExamAdminExam["windowState"]) => exams.filter((exam) => exam.windowState === state).length;
  const stats = [
    { label: "Open now", value: count("open") },
    { label: "Opening soon", value: count("opening_soon") },
    { label: "Closed", value: count("closed") },
    { label: "Dates not set", value: count("dates_not_set") },
    { label: "In To record", value: exams.filter(isOn).length },
  ];
  return (
    <section aria-label="Summary">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map(({ label, value }) => (
          <Card key={label} elevation="sm" className="flex flex-col-reverse gap-1 p-4">
            <dt className="text-xs font-medium text-text-muted">{label}</dt>
            <dd className="font-mono text-2xl font-bold text-text-primary">{value}</dd>
          </Card>
        ))}
      </dl>
    </section>
  );
}

/** The registration status for today: `Open now · closes 28 Nov`, `Opening soon · 10 Dec`, `Closed · 18 Nov` or `Dates not set`. */
function registrationStatus({ windowState, opensOn, closesOn }: NvsExamAdminExam): string {
  if (windowState === "dates_not_set" || opensOn == null || closesOn == null) return "Dates not set";
  if (windowState === "opening_soon") return `Opening soon · ${formatShortExamDate(opensOn)}`;
  if (windowState === "open") return `Open now · closes ${formatShortExamDate(closesOn)}`;
  return `Closed · ${formatShortExamDate(closesOn)}`;
}

/**
 * What the *In To record* switch says beside it: before opening it turns on by
 * itself; without both dates it waits for them; on after closing, a reminder
 * to turn it off. Otherwise nothing.
 */
function switchNote(exam: NvsExamAdminExam): string | null {
  if (exam.windowState === "dates_not_set") return "Set dates first; turns on when registration opens";
  if (exam.windowState === "opening_soon" && exam.opensOn != null)
    return `Turns on by itself ${formatShortExamDate(exam.opensOn)}`;
  if (exam.windowState === "closed" && isOn(exam)) return "Turn off when collection is done";
  return null;
}

const CELL = "px-3 py-2 align-middle";
const DATE_INPUT =
  "rounded-md border border-border bg-bg-card px-2 py-1 font-mono text-xs text-text-primary disabled:cursor-not-allowed disabled:bg-bg";

/** Whether the switch can be used: the exam is visible and its registration has opened. */
const canToggle = (exam: NvsExamAdminExam) =>
  exam.visible && (exam.windowState === "open" || exam.windowState === "closed");

/** A row's two date inputs as typed: `""` is an empty input. */
type RawWindow = Record<keyof NvsExamWindow, string>;

const rawWindow = (window: NvsExamWindow): RawWindow => ({ opensOn: window.opensOn ?? "", closesOn: window.closesOn ?? "" });

const sameRaw = (a: RawWindow | null, b: RawWindow) => a != null && a.opensOn === b.opensOn && a.closesOn === b.closesOn;

const CLOSES_BEFORE_OPENS = "Closes is before Opens. Not saved.";

/** The words for each date input, in messages. */
const DATE_LABEL: Record<keyof NvsExamWindow, string> = { opensOn: "Opens", closesOn: "Closes" };

/**
 * Closes before Opens, judged only once both inputs hold whole registration
 * dates, so a year still being typed (`0002-…`) never trips it.
 */
const closesBeforeOpens = ({ opensOn, closesOn }: RawWindow) =>
  isRegistrationDate(opensOn) && isRegistrationDate(closesOn) && closesOn < opensOn;

/**
 * One row's dates and saves. Typing only changes the row's draft; a date is
 * saved when its input is left (blur) or Enter is pressed, and only when it
 * differs from what is stored and is either a whole registration date
 * (`YYYY-MM-DD`, year 2000–2100) or deliberately emptied. A date input still
 * being typed reports partial years (`0002-01-15`) or, with a part missing,
 * `""` and `validity.badInput`; leaving it like that saves nothing and puts
 * the stored date back. Closes before Opens is flagged and not saved. Both
 * dates are sent (an empty one as null). The date inputs are never disabled
 * while a save runs, so focus and keystrokes are not lost.
 */
function useExamRowSave(exam: NvsExamAdminExam, onSave: (change: NvsExamChange) => Promise<SaveResult>) {
  const stored = rawWindow(exam);
  // The inputs as typed or being saved; null shows the stored dates.
  const [draft, setDraft] = useState<RawWindow | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dates = draft ?? stored;
  const invalid = closesBeforeOpens(dates);

  async function save(change: NvsExamChange, sent: RawWindow | null = null) {
    setSaving(true);
    setError(null);
    const result = await onSave(change);
    setSaving(false);
    // Typing that began while the save ran stays on screen.
    setDraft((current) => (sameRaw(current, sent ?? stored) ? null : current));
    if (!result.ok) setError(result.message ?? `Couldn't save ${exam.name}. Please try again.`);
  }

  function changeDate(which: keyof NvsExamWindow, value: string) {
    setDraft({ ...dates, [which]: value });
    setError(null);
  }

  /** Leaving a date input (or Enter): save the row's dates if they are whole and changed. */
  function commitDate(which: keyof NvsExamWindow, input: HTMLInputElement) {
    const value = dates[which];
    const partial = value === "" ? input.validity.badInput : !isRegistrationDate(value);
    if (partial) {
      // Put the stored date back, in the browser's half-typed input too.
      input.value = stored[which];
      setDraft(sameRaw({ ...dates, [which]: stored[which] }, stored) ? null : { ...dates, [which]: stored[which] });
      setError(`${DATE_LABEL[which]} needs a whole date (year 2000 or later). Not saved.`);
      return;
    }
    const other = which === "opensOn" ? "closesOn" : "opensOn";
    // The other input may hold an unsaved Closes-before-Opens; only whole dates are sent.
    const next = { ...stored, [which]: value, ...(isRegistrationDate(dates[other]) ? { [other]: dates[other] } : {}) };
    if (sameRaw(next, stored)) {
      if (!invalid) setDraft(null);
      return;
    }
    if (closesBeforeOpens(next)) {
      setError(CLOSES_BEFORE_OPENS);
      return;
    }
    setDraft(next);
    void save({ opensOn: next.opensOn || null, closesOn: next.closesOn || null }, next);
  }

  return { dates, invalid, saving, error, save, changeDate, commitDate };
}

/** The *In To record* switch and what it says beside it. */
function InToRecordSwitch({ exam, locked, onToggle }: { exam: NvsExamAdminExam; locked: boolean; onToggle: () => void }) {
  const on = isOn(exam);
  const note = switchNote(exam);
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`In To record for ${exam.name}`}
        disabled={locked || !canToggle(exam)}
        onClick={onToggle}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full disabled:cursor-not-allowed ${
          on ? "bg-success" : "bg-border"
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-block h-4 w-4 rounded-full bg-bg-card shadow transition-transform ${
            on ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </button>
      {note && <span className="text-xs text-text-muted">{note}</span>}
    </div>
  );
}

/**
 * One NVS Exam's row. The switch works only for a visible exam that has
 * opened. A hidden exam's row is greyed out, all but its Visible to schools
 * cell. A read-only admin gets no working control.
 */
function ExamRow({
  exam,
  readOnly,
  onSave,
}: {
  exam: NvsExamAdminExam;
  readOnly: boolean;
  onSave: (change: NvsExamChange) => Promise<SaveResult>;
}) {
  const { dates, invalid, saving, error, save, changeDate, commitDate } = useExamRowSave(exam, onSave);
  const cell = exam.visible ? CELL : `${CELL} opacity-50`;
  const locked = readOnly || saving;
  const message = error ?? (invalid ? CLOSES_BEFORE_OPENS : null);
  const dateEvents = (which: keyof NvsExamWindow) => ({
    onChange: (event: ChangeEvent<HTMLInputElement>) => changeDate(which, event.target.value),
    onBlur: (event: FocusEvent<HTMLInputElement>) => commitDate(which, event.currentTarget),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Enter") commitDate(which, event.currentTarget);
    },
  });

  return (
    <tr className="border-t border-border">
      <th scope="row" className={`${cell} text-left font-medium text-text-primary`}>
        {exam.name}
      </th>
      <td className={cell}>
        {exam.examPreparingFor ? (
          <Badge variant="info">{exam.examPreparingFor}</Badge>
        ) : (
          <span className="text-text-muted">—</span>
        )}
      </td>
      <td className={cell}>
        <input
          type="date"
          aria-label={`Opens for ${exam.name}`}
          value={dates.opensOn}
          {...dateEvents("opensOn")}
          disabled={readOnly}
          className={DATE_INPUT}
        />
      </td>
      <td className={cell}>
        <input
          type="date"
          aria-label={`Closes for ${exam.name}`}
          aria-invalid={invalid || undefined}
          value={dates.closesOn}
          {...dateEvents("closesOn")}
          disabled={readOnly}
          className={`${DATE_INPUT} ${invalid ? "border-danger" : ""}`}
        />
      </td>
      <td className={`${cell} text-text-secondary`}>
        <span className="whitespace-nowrap">{registrationStatus(exam)}</span>
        {message && (
          <p role="alert" className="mt-1 text-xs text-danger">
            {message}
          </p>
        )}
      </td>
      <td className={cell}>
        <InToRecordSwitch exam={exam} locked={locked} onToggle={() => void save({ inToRecord: !isOn(exam) })} />
      </td>
      <td className={CELL}>
        <div className="flex items-center gap-2">
          <span className="text-text-primary">{exam.visible ? "Visible" : "Hidden"}</span>
          <Button variant="secondary" size="sm" disabled={locked} onClick={() => void save({ visible: !exam.visible })}>
            {exam.visible ? "Hide" : "Make visible"}
          </Button>
        </div>
      </td>
    </tr>
  );
}

/** An offered exam's value in the dropdown: `examId:session` (session blank when it has none). */
const addableValue = (exam: NvsExamAddableExam) => `${exam.examId}:${exam.examSession ?? ""}`;

const EMPTY_ADD_FORM = { exam: "", examPreparingFor: "", opensOn: "", closesOn: "" };

/**
 * Add exam: a dropdown of the competitive exams not on the year's list (an
 * exam with sessions once per missing session), Exam Preparing For or None,
 * and optional Opens and Closes. Closes before Opens, or a date whose year is
 * not 2000–2100 (still being typed), is flagged and cannot be sent. No free-text exam. A read-only admin gets no working control.
 */
function AddExam({
  addableExams,
  readOnly,
  onAdd,
}: {
  addableExams: NvsExamAddableExam[];
  readOnly: boolean;
  onAdd: (request: NvsExamAddRequest) => Promise<{ ok: true } | { ok: false; error: string | null }>;
}) {
  const [form, setForm] = useState(EMPTY_ADD_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const picked = addableExams.find((exam) => addableValue(exam) === form.exam) ?? null;
  const invalid = !isValidRegistrationWindow({ opensOn: form.opensOn || null, closesOn: form.closesOn || null });
  // A year still being typed (`0202-…`): never sent; the API refuses it too.
  const partialDate = [form.opensOn, form.closesOn].some((value) => value !== "" && !isRegistrationDate(value));
  const locked = readOnly || saving;
  const set = (field: keyof typeof EMPTY_ADD_FORM) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!picked || invalid || partialDate || locked) return;
    const request: NvsExamAddRequest = {
      examId: picked.examId,
      examSession: picked.examSession,
      examPreparingFor: form.examPreparingFor || null,
    };
    if (form.opensOn) request.opensOn = form.opensOn;
    if (form.closesOn) request.closesOn = form.closesOn;
    setSaving(true);
    setError(null);
    const result = await onAdd(request);
    setSaving(false);
    if (result.ok) setForm(EMPTY_ADD_FORM);
    else setError(`Couldn't add ${picked.name}${result.error ? `: ${result.error}` : ". Please try again."}`);
  }

  return (
    <section aria-label="Add exam">
      <Card elevation="sm" className="space-y-3 p-4">
        <h2 className="text-sm font-bold uppercase tracking-wide text-text-primary">Add exam</h2>
        {addableExams.length === 0 ? (
          <p className="text-sm text-text-muted">Every competitive exam is already on this year&apos;s list.</p>
        ) : (
          <form onSubmit={submit} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <FormLabel htmlFor="add-exam-exam">Exam</FormLabel>
              <Select id="add-exam-exam" value={form.exam} onChange={set("exam")} disabled={locked}>
                <option value="">Pick an exam</option>
                {addableExams.map((exam) => (
                  <option key={addableValue(exam)} value={addableValue(exam)}>
                    {exam.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FormLabel htmlFor="add-exam-preparing-for">Exam Preparing For</FormLabel>
              <Select
                id="add-exam-preparing-for"
                value={form.examPreparingFor}
                onChange={set("examPreparingFor")}
                disabled={locked}
              >
                <option value="">None</option>
                {NVS_EXAM_PREPARING_FOR.map((stream) => (
                  <option key={stream} value={stream}>
                    {stream}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FormLabel htmlFor="add-exam-opens">Opens</FormLabel>
              <Input id="add-exam-opens" type="date" value={form.opensOn} onChange={set("opensOn")} disabled={locked} />
            </div>
            <div>
              <FormLabel htmlFor="add-exam-closes">Closes</FormLabel>
              <Input
                id="add-exam-closes"
                type="date"
                value={form.closesOn}
                onChange={set("closesOn")}
                disabled={locked}
                aria-invalid={invalid || undefined}
                className={invalid ? "border-danger" : ""}
              />
            </div>
            <Button type="submit" disabled={locked || !picked || invalid || partialDate}>
              Add exam
            </Button>
          </form>
        )}
        {invalid && (
          <p role="alert" className="text-xs text-danger">
            Closes is before Opens.
          </p>
        )}
        {!invalid && partialDate && (
          <p role="alert" className="text-xs text-danger">
            Enter whole dates (year 2000 or later).
          </p>
        )}
        {!invalid && !partialDate && error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}
      </Card>
    </section>
  );
}

/**
 * `readOnly`: the viewer is a read-only admin, who sees every value and can
 * change nothing (the API refuses their writes too).
 */
export default function NvsExamsAdmin({ readOnly }: { readOnly: boolean }) {
  const { state, retry, save, add } = useNvsExams();

  if (state.status !== "loaded") {
    return <NotLoaded failed={state.status === "failed"} what="NVS Exams" onRetry={retry} />;
  }

  const { exams, addableExams } = state.data;
  return (
    <div className="space-y-6">
      {readOnly && (
        <p className="text-sm text-text-muted">View only: you can see every NVS Exam but not change them.</p>
      )}
      <Summary exams={exams} />
      {exams.length === 0 ? (
        <Card elevation="sm" className="p-8 text-center text-sm text-text-muted">
          No NVS Exams on this year&apos;s list yet.
        </Card>
      ) : (
        <Card elevation="sm" className="overflow-x-auto">
          <table className="w-full min-w-4xl text-sm">
            <thead className="bg-bg text-left text-xs uppercase tracking-wide text-text-muted">
              <tr>
                <th scope="col" className="px-3 py-2">
                  Exam
                </th>
                <th scope="col" className="px-3 py-2">
                  Exam Preparing For
                </th>
                <th scope="col" className="px-3 py-2">
                  Opens
                </th>
                <th scope="col" className="px-3 py-2">
                  Closes
                </th>
                <th scope="col" className="px-3 py-2">
                  Registration
                </th>
                <th scope="col" className="px-3 py-2">
                  In To record
                </th>
                <th scope="col" className="px-3 py-2">
                  Visible to schools
                </th>
              </tr>
            </thead>
            <tbody>
              {exams.map((exam) => (
                <ExamRow key={exam.id} exam={exam} readOnly={readOnly} onSave={(change) => save(exam.id, change)} />
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <AddExam addableExams={addableExams} readOnly={readOnly} onAdd={add} />
    </div>
  );
}
