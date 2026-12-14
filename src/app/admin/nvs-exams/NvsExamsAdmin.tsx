"use client";

// The `/admin/nvs-exams` screen (#613, PRD §7): every NVS Exam of the year,
// hidden ones included, in list order, with its registration dates, status,
// *In To record* switch and visibility, and the summary counts above them.
// Window state and effective *In To record* come from the server for its IST
// `today` (`GET /api/admin/nvs-exams`); the screen only counts and words them.
// An Admin's changes go to `PATCH /api/admin/nvs-exams/[id]`, and Add exam to
// `POST /api/admin/nvs-exams`; both answer the whole list read fresh, so the
// rows, the summary and the exams still offered are current at once.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { formatShortExamDate } from "@/components/exam-data/exam-dates";
import { Badge, Button, Card, FormLabel, Input, Select } from "@/components/ui";
import { isValidRegistrationWindow, NVS_EXAM_PREPARING_FOR, type NvsExamWindow } from "@/lib/nvs-exam-rules";
import type {
  NvsExamAddableExam,
  NvsExamAddRequest,
  NvsExamAdminExam,
  NvsExamAdminResponse,
} from "@/types/exam-data";

/** Effective *In To record* as the screen shows it: a hidden exam's switch is always off. */
const isOn = (exam: NvsExamAdminExam) => exam.visible && exam.inToRecord;

/** One change an Admin sends: both dates, visibility, or the *In To record* switch. */
type NvsExamChange = NvsExamWindow | { visible: boolean } | { inToRecord: boolean };

type LoadState = { status: "loading" } | { status: "failed" } | { status: "loaded"; data: NvsExamAdminResponse };

function useNvsExams() {
  const [state, setState] = useState<LoadState>({ status: "loading" });
  // Only the latest request may set state, and none after unmount.
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    try {
      const response = await fetch("/api/admin/nvs-exams", {
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as NvsExamAdminResponse;
      if (request === latestRequest.current) setState({ status: "loaded", data });
    } catch {
      if (request === latestRequest.current) setState({ status: "failed" });
    }
  }, []);

  useEffect(() => {
    const requests = latestRequest;
    void load();
    return () => {
      requests.current++;
    };
  }, [load]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  /** Sends one change; on success the answer (the whole list) replaces what is shown. False on any failure. */
  const save = useCallback(async (id: number, change: NvsExamChange): Promise<boolean> => {
    const request = ++latestRequest.current;
    try {
      const response = await fetch(`/api/admin/nvs-exams/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      if (!response.ok) return false;
      const data = (await response.json()) as NvsExamAdminResponse;
      if (request === latestRequest.current) setState({ status: "loaded", data });
      return true;
    } catch {
      return false;
    }
  }, []);

  /** Adds one exam; on success the answer (the whole list) replaces what is shown. Else the refusal to show. */
  const add = useCallback(async (request: NvsExamAddRequest): Promise<{ ok: true } | { ok: false; error: string | null }> => {
    const requestNumber = ++latestRequest.current;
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
      if (requestNumber === latestRequest.current) setState({ status: "loaded", data: data as NvsExamAdminResponse });
      return { ok: true };
    } catch {
      return { ok: false, error: null };
    }
  }, []);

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

/**
 * One NVS Exam's row. Dates save on change (both are sent; a cleared one as
 * null); Closes before Opens is flagged and not saved. The switch works only
 * for a visible exam that has opened. A hidden exam's row is greyed out, all
 * but its Visible to schools cell. A read-only admin gets no working control.
 */
function ExamRow({
  exam,
  readOnly,
  onSave,
}: {
  exam: NvsExamAdminExam;
  readOnly: boolean;
  onSave: (change: NvsExamChange) => Promise<boolean>;
}) {
  // Dates being saved, or refused as Closes before Opens; null shows the saved ones.
  const [draft, setDraft] = useState<NvsExamWindow | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const note = switchNote(exam);
  const on = isOn(exam);
  const cell = exam.visible ? CELL : `${CELL} opacity-50`;
  const dates = draft ?? { opensOn: exam.opensOn, closesOn: exam.closesOn };
  const invalid = !isValidRegistrationWindow(dates);
  const locked = readOnly || saving;

  async function save(change: NvsExamChange) {
    setSaving(true);
    setError(null);
    const saved = await onSave(change);
    setSaving(false);
    setDraft(null);
    if (!saved) setError(`Couldn't save ${exam.name}. Please try again.`);
  }

  function changeDate(which: keyof NvsExamWindow, value: string) {
    const next = { ...dates, [which]: value || null };
    setDraft(next);
    if (!isValidRegistrationWindow(next)) {
      setError("Closes is before Opens. Not saved.");
      return;
    }
    void save(next);
  }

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
          value={dates.opensOn ?? ""}
          onChange={(event) => changeDate("opensOn", event.target.value)}
          disabled={locked}
          className={DATE_INPUT}
        />
      </td>
      <td className={cell}>
        <input
          type="date"
          aria-label={`Closes for ${exam.name}`}
          aria-invalid={invalid || undefined}
          value={dates.closesOn ?? ""}
          onChange={(event) => changeDate("closesOn", event.target.value)}
          disabled={locked}
          className={`${DATE_INPUT} ${invalid ? "border-danger" : ""}`}
        />
      </td>
      <td className={`${cell} text-text-secondary`}>
        <span className="whitespace-nowrap">{registrationStatus(exam)}</span>
        {error && (
          <p role="alert" className="mt-1 text-xs text-danger">
            {error}
          </p>
        )}
      </td>
      <td className={cell}>
        <div className="flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={`In To record for ${exam.name}`}
            disabled={locked || !canToggle(exam)}
            onClick={() => void save({ inToRecord: !on })}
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
      </td>
      <td className={CELL}>
        <div className="flex items-center gap-2">
          <span className="text-text-primary">{exam.visible ? "Visible" : "Hidden"}</span>
          <Button
            variant="secondary"
            size="sm"
            disabled={locked}
            onClick={() => void save({ visible: !exam.visible })}
          >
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
 * and optional Opens and Closes. Closes before Opens is flagged and cannot be
 * sent. No free-text exam. A read-only admin gets no working control.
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
  const locked = readOnly || saving;
  const set = (field: keyof typeof EMPTY_ADD_FORM) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!picked || invalid || locked) return;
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
            <Button type="submit" disabled={locked || !picked || invalid}>
              Add exam
            </Button>
          </form>
        )}
        {invalid && (
          <p role="alert" className="text-xs text-danger">
            Closes is before Opens.
          </p>
        )}
        {!invalid && error && (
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

  if (state.status === "loading") {
    return <p className="py-8 text-center text-sm text-text-muted">Loading NVS Exams…</p>;
  }

  if (state.status === "failed") {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border border-danger bg-danger-bg p-4">
        <p className="text-sm text-text-primary">Couldn&apos;t load NVS Exams. Please try again.</p>
        <Button variant="secondary" onClick={retry}>
          Retry
        </Button>
      </div>
    );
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
          <table className="w-full min-w-[56rem] text-sm">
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
