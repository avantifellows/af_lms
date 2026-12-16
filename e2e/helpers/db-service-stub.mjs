// A stand-in for the DB Service during e2e runs, so no spec ever reaches a
// real one, and server code that writes through it can run end to end. It
// implements what the Blended Learning JEE form, Exams tab, Exam Data Tab and
// NVS Exams admin journeys hit, against the e2e database, the way the DB
// Service does (db-service#915 for `application_status`, `not_applied_reason`,
// `session_not_applied` and the `exam_occurrence` registration window):
//
//   POST   /api/student-exam-record       create, or update the row the request describes:
//                                          not_applied → the Student's row for the exam and year;
//                                          applied → the row with that number (trimmed,
//                                          case-insensitive), else a not_applied row for the
//                                          exam and year (dropping the sessions it now applies
//                                          for from session_not_applied), else a new row
//   PATCH  /api/student-exam-record/:id   update only the keys sent + retire acknowledgements
//   DELETE /api/student-exam-record/:id   retire acknowledgements + delete + history
//
// Both writes check the row as it will be stored, as the DB Service's
// changeset does, and answer 422 { errors: { field: [message] } }: a status
// other than applied / not_applied; applied without a number; a number over
// 255 characters; not_applied sent with a number or sessions (a stored number
// and sessions are cleared instead); a reason over 1000 characters; a
// malformed session_not_applied; a session both applied for and not.
//   POST   /api/exam_occurrence           create (db-service#915: registration dates, unique
//                                          exam + year + session; see the section below)
//   PATCH  /api/exam_occurrence/:id       update the fields sent (PUT does the same)
//   POST   /api/lms-student-document      insert (+ replace-in-slot & history for linked acks)
//   DELETE /api/lms-student-document/:id  soft delete (+ history for linked acks)
//   PATCH  /api/lms/students/:id/update-with-enrollments   Edit Student: stores the profile fields sent
//   POST   /api/lms/students/bulk-create-with-enrollments  Add Student: answers "created" only
//
// Edit Student stores what the LMS sends, as sent. It checks nothing the DB
// Service checks (db-service#921: an active G10 Board code, a whole-number Grade
// 10 %, CWSN and Category as a pair), so a spec that passes here does not prove
// the DB Service would accept the request.
//
// Deliberately does NOT mimic: creating the added Student (a spec reads the rows
// sent from /__requests instead), a Grade or exam change moving the Student's
// Batch (Edit Student), FOR UPDATE row locking / concurrency races,
// the other Ecto changeset validation errors (e.g. refusing student_id changes
// with live docs, invalid exam_session values, exam_year range, exam contact
// fields), GET /api/lms-student-document, or GET / DELETE /api/exam_occurrence
// (af_lms reads occurrences from Postgres and never deletes one).
//
// It also stands in for AWS KMS at /kms (EXAM_PASSWORD_KMS_ENDPOINT), so the
// exam-portal password can be set and revealed without real credentials:
// Encrypt and Decrypt only, with a fake "ciphertext" that is the plaintext
// and its key and encryption context in base64 JSON. Decrypt refuses one made
// under another key or context, as KMS does. Test data only: never real KMS.
//
// Like the real service it answers with the whole record, application
// password included, so specs can prove the app never passes it on. Every
// request is kept for specs to read at GET /__requests. Anything else is 404.

import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import pg from "pg";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../.env.test"), quiet: true });

const PORT = Number(process.env.E2E_DB_SERVICE_PORT || 3902);
const TOKEN = process.env.E2E_DB_SERVICE_TOKEN || "e2e-db-service-token";
const pool = new pg.Pool({
  host: "localhost",
  port: 5432,
  user: process.env.TEST_DB_USER || "postgres",
  password: process.env.TEST_DB_PASSWORD || "postgres",
  database: "af_lms_test",
  ssl: false,
  max: 2,
});

const EXAM_RECORD_FIELDS = [
  "student_id",
  "exam_id",
  "application_number",
  "application_status",
  "not_applied_reason",
  "session_not_applied",
  "application_password",
  "application_password_ciphertext",
  "exam_year",
  "sessions_applied",
];
const HISTORY_TRACKED_FIELDS = [
  "student_id",
  "exam_id",
  "application_number",
  "application_status",
  "not_applied_reason",
  "session_not_applied",
  "exam_year",
  "sessions_applied",
];
const EXAM_RECORD_COLUMNS =
  "id, student_id, exam_id, application_number, application_status, not_applied_reason, session_not_applied, application_password, application_password_ciphertext, exam_year, sessions_applied";
const APPLIED = "applied";
const NOT_APPLIED = "not_applied";
const MAX_EXAM_SESSION = 4;
const MAX_REASON_LENGTH = 1000;
const MAX_APPLICATION_NUMBER_LENGTH = 255;
const DOCUMENT_COLUMNS =
  "id, student_id, document_type, pages, metadata, student_exam_record_id, exam_session, uploaded_by, deleted_at, inserted_at, updated_at";
const requests = [];

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

function normString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, 255) : null;
}

function historyMeta(body, searchParams) {
  return {
    source: normString(body?.history_source ?? searchParams?.get("history_source")),
    actorEmail: normString(body?.history_actor_email ?? searchParams?.get("history_actor_email")),
  };
}

function normAppNumber(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : null;
}

function sameJsonValue(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

async function writeHistory(entry) {
  await pool.query(
    `INSERT INTO student_exam_record_history
       (student_exam_record_id, student_id, action, source, actor_email, changes, document_id, inserted_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, now() AT TIME ZONE 'UTC')`,
    [
      entry.student_exam_record_id,
      entry.student_id,
      entry.action,
      entry.source ?? null,
      entry.actor_email ?? null,
      JSON.stringify(entry.changes ?? {}),
      entry.document_id ?? null,
    ]
  );
}

async function recordRetiredDocs(record, docs, reason, meta) {
  for (const doc of docs) {
    await writeHistory({
      student_exam_record_id: record.id,
      student_id: record.student_id,
      action: "document_retired",
      source: meta.source,
      actor_email: meta.actorEmail,
      document_id: doc.id,
      changes: { document_id: Number(doc.id), exam_session: doc.exam_session, reason },
    });
  }
}

async function retireAllExamDocs(record, reason, meta) {
  const retired = await pool.query(
    `UPDATE lms_student_documents
     SET deleted_at = now(), updated_at = now()
     WHERE student_exam_record_id = $1 AND deleted_at IS NULL
     RETURNING id, exam_session`,
    [record.id]
  );
  await recordRetiredDocs(record, retired.rows, reason, meta);
}

async function retireDocsOutsideSessions(record, sessions, meta) {
  const list = Array.isArray(sessions) ? sessions : [];
  const retired =
    list.length === 0
      ? await pool.query(
          `UPDATE lms_student_documents
           SET deleted_at = now(), updated_at = now()
           WHERE student_exam_record_id = $1 AND deleted_at IS NULL AND exam_session IS NOT NULL
           RETURNING id, exam_session`,
          [record.id]
        )
      : await pool.query(
          `UPDATE lms_student_documents
           SET deleted_at = now(), updated_at = now()
           WHERE student_exam_record_id = $1 AND deleted_at IS NULL
             AND (exam_session IS NULL OR NOT (exam_session = ANY($2::int[])))
           RETURNING id, exam_session`,
          [record.id, list]
        );
  await recordRetiredDocs(record, retired.rows, "session_unticked", meta);
}

// The keys the DB Service's changeset would cast, in a fixed order.
function castFields(body) {
  return EXAM_RECORD_FIELDS.filter((field) => Object.hasOwn(body, field));
}

const codepoints = (value) => [...value].length;
const presentString = (value) => typeof value === "string" && value.trim() !== "";
const trimToNil = (value) => (typeof value === "string" ? value.trim() || null : value ?? null);

// sessions_applied is a set: [2, 1, 2] is stored as [1, 2], and [] as null.
// e2e-only: mirrors db-service#915's rules, exercised by Playwright, so unit coverage never sees it.
// fallow-ignore-next-line complexity
function normalizeSessionsApplied(value, addError) {
  if (value == null) return null;
  if (!Array.isArray(value) || !value.every(Number.isInteger)) {
    addError("sessions_applied", "is invalid");
    return value;
  }
  if (value.some((session) => session < 1 || session > MAX_EXAM_SESSION)) {
    addError("sessions_applied", `must be session numbers between 1 and ${MAX_EXAM_SESSION}`);
  }
  const sessions = [...new Set(value)].sort((a, b) => a - b);
  return sessions.length ? sessions : null;
}

// session_not_applied is stored in one shape only, {"2": {"reason": "…" | null}},
// with reasons trimmed (blank is null), and {} as null.
// e2e-only: mirrors db-service#915's rules, exercised by Playwright, so unit coverage never sees it.
// fallow-ignore-next-line complexity
function normalizeSessionNotApplied(value, addError) {
  if (value == null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    addError("session_not_applied", "is invalid");
    return value;
  }
  const normalized = {};
  for (const [session, entry] of Object.entries(value)) {
    if (!/^[1-9]\d*$/.test(session) || Number(session) > MAX_EXAM_SESSION) {
      addError("session_not_applied", `keys must be session numbers between 1 and ${MAX_EXAM_SESSION}`);
      return value;
    }
    const extraKeys = entry && typeof entry === "object" && !Array.isArray(entry) ? Object.keys(entry).filter((key) => key !== "reason") : null;
    const reason = extraKeys ? entry.reason ?? null : undefined;
    if (!extraKeys || extraKeys.length > 0 || (reason !== null && typeof reason !== "string")) {
      addError("session_not_applied", 'each session must be an object with only an optional "reason" string');
      return value;
    }
    const trimmed = trimToNil(reason);
    if (trimmed != null && codepoints(trimmed) > MAX_REASON_LENGTH) {
      addError("session_not_applied", `reasons should be at most ${MAX_REASON_LENGTH} character(s)`);
      return value;
    }
    normalized[session] = { reason: trimmed };
  }
  return Object.keys(normalized).length ? normalized : null;
}

// The DB Service's changeset (db-service#915), applied to `base` (the stored
// row, or a new row's defaults): the row as it would be stored, or the errors
// a 422 carries.
// e2e-only: mirrors db-service#915's rules, exercised by Playwright, so unit coverage never sees it.
// fallow-ignore-next-line complexity
function examRecordChangeset(base, body) {
  const errors = {};
  const addError = (field, message) => (errors[field] ??= []).push(message);
  const row = { ...base };
  for (const field of castFields(body)) row[field] = body[field];

  if (row.student_id == null) addError("student_id", "can't be blank");
  if (row.exam_id == null) addError("exam_id", "can't be blank");
  if (Object.hasOwn(body, "application_status")) {
    const status = typeof body.application_status === "string" ? body.application_status.trim() : null;
    if (!status) addError("application_status", "can't be blank");
    else if (![APPLIED, NOT_APPLIED].includes(body.application_status)) {
      addError("application_status", `must be one of: ${APPLIED}, ${NOT_APPLIED}`);
    }
  }
  if (Object.hasOwn(body, "application_number")) row.application_number = trimToNil(body.application_number);
  if (Object.hasOwn(body, "not_applied_reason")) row.not_applied_reason = trimToNil(body.not_applied_reason);
  if (typeof row.application_number === "string" && codepoints(row.application_number) > MAX_APPLICATION_NUMBER_LENGTH) {
    addError("application_number", `should be at most ${MAX_APPLICATION_NUMBER_LENGTH} character(s)`);
  }
  if (Object.hasOwn(body, "sessions_applied")) row.sessions_applied = normalizeSessionsApplied(body.sessions_applied, addError);
  if (Object.hasOwn(body, "session_not_applied")) {
    row.session_not_applied = normalizeSessionNotApplied(body.session_not_applied, addError);
  }

  // Not applied holds no application: what the row holds is cleared, but a
  // request that sends a number or sessions with not_applied contradicts itself.
  if (row.application_status === NOT_APPLIED) {
    if (presentString(body.application_number)) {
      addError("application_number", `must be blank when application_status is ${NOT_APPLIED}`);
    } else row.application_number = null;
    if (Array.isArray(body.sessions_applied) && body.sessions_applied.length > 0) {
      addError("sessions_applied", `must be blank when application_status is ${NOT_APPLIED}`);
    } else row.sessions_applied = null;
  } else {
    if (!row.application_number) addError("application_number", "can't be blank");
    row.not_applied_reason = null;
  }
  if (typeof row.not_applied_reason === "string" && codepoints(row.not_applied_reason) > MAX_REASON_LENGTH) {
    addError("not_applied_reason", `should be at most ${MAX_REASON_LENGTH} character(s)`);
  }

  // A session is either applied for or not, held against the row as it will be stored.
  const notApplied = row.session_not_applied && typeof row.session_not_applied === "object" ? row.session_not_applied : {};
  const overlap = (Array.isArray(row.sessions_applied) ? row.sessions_applied : []).filter((session) =>
    Object.hasOwn(notApplied, String(session)),
  );
  if (overlap.length > 0) {
    addError("session_not_applied", `must not include a session that is in sessions_applied (${overlap.join(", ")})`);
  }

  return Object.keys(errors).length ? { errors } : { row };
}

const unprocessable = (errors) => ({ status: 422, body: { errors } });

// A column value as the SQL parameter for it: jsonb goes as JSON text.
const columnValue = (field, value) => (field === "session_not_applied" && value != null ? JSON.stringify(value) : value);

function buildUpdateChanges(before, updated, fields) {
  // As Ecto's changes: every tracked field whose stored value moved, whether
  // sent or cleared by the status rule.
  const changes = {};
  for (const field of HISTORY_TRACKED_FIELDS) {
    if (!sameJsonValue(before[field], updated[field])) {
      changes[field] = [before[field] ?? null, updated[field] ?? null];
    }
  }
  const pwChanged =
    (fields.includes("application_password") &&
      !sameJsonValue(before.application_password, updated.application_password)) ||
    (fields.includes("application_password_ciphertext") &&
      !sameJsonValue(before.application_password_ciphertext, updated.application_password_ciphertext));
  if (pwChanged) changes.application_password = "changed";
  return changes;
}

// Mirror db-service retirement precedence: marked not applied > exam_id > set
// exam_year > real number > sessions.
// e2e-only: mirrors db-service#915's rules, exercised by Playwright, so unit coverage never sees it.
// fallow-ignore-next-line complexity
async function retireDocsForUpdate(before, updated, meta) {
  if (before.application_status !== NOT_APPLIED && updated.application_status === NOT_APPLIED) {
    await retireAllExamDocs(updated, "marked_not_applied", meta);
  } else if (Number(before.exam_id) !== Number(updated.exam_id)) {
    await retireAllExamDocs(updated, "exam_changed", meta);
  } else if (before.exam_year !== null && updated.exam_year !== before.exam_year) {
    await retireAllExamDocs(updated, "year_changed", meta);
  } else if (normAppNumber(before.application_number) !== normAppNumber(updated.application_number)) {
    await retireAllExamDocs(updated, "application_number_changed", meta);
  } else if (!sameJsonValue(before.sessions_applied, updated.sessions_applied)) {
    await retireDocsOutsideSessions(updated, updated.sessions_applied, meta);
  }
}

async function readExamRecord(id) {
  const result = await pool.query(`SELECT ${EXAM_RECORD_COLUMNS} FROM student_exam_record WHERE id = $1`, [id]);
  return result.rows[0] ?? null;
}

// → { status: 200, body: record } | { status: 404 | 422, body: errors }
async function updateExamRecord(id, body, meta) {
  const before = await readExamRecord(id);
  if (!before) return { status: 404, body: { errors: { detail: "Not Found" } } };

  const checked = examRecordChangeset(before, body);
  if (checked.errors) return unprocessable(checked.errors);
  const fields = EXAM_RECORD_FIELDS.filter(
    (field) => Object.hasOwn(body, field) || !sameJsonValue(before[field], checked.row[field]),
  );
  const sets = fields.map((field, index) => `${field} = $${index + 2}`);
  const result = await pool.query(
    `UPDATE student_exam_record SET ${[...sets, "updated_at = now()"].join(", ")}
     WHERE id = $1 RETURNING ${EXAM_RECORD_COLUMNS}`,
    [id, ...fields.map((field) => columnValue(field, checked.row[field]))]
  );
  const updated = result.rows[0];

  const changes = buildUpdateChanges(before, updated, fields);
  if (Object.keys(changes).length > 0) {
    await writeHistory({
      student_exam_record_id: updated.id,
      student_id: updated.student_id,
      action: "updated",
      source: meta.source,
      actor_email: meta.actorEmail,
      changes,
    });
  }
  await retireDocsForUpdate(before, updated, meta);
  return { status: 200, body: updated };
}

// The Student's row for the exam and year (a missing year matches a row with
// no year): a not_applied row before an applied one, then the oldest.
async function findRowForExamYear(key, notAppliedOnly) {
  if (key.exam_id == null) return null;
  const result = await pool.query(
    `SELECT id FROM student_exam_record
     WHERE student_id = $1 AND exam_id = $2 AND exam_year IS NOT DISTINCT FROM $3
       AND ($4::boolean = false OR application_status = '${NOT_APPLIED}')
     ORDER BY (application_status <> '${NOT_APPLIED}'), id
     LIMIT 1`,
    [key.student_id, key.exam_id, key.exam_year ?? null, notAppliedOnly]
  );
  return result.rows[0]?.id ?? null;
}

// The Student's row with this number, trimmed and case-insensitive; the oldest.
async function findRowForNumber(key) {
  const result = await pool.query(
    `SELECT id FROM student_exam_record
     WHERE student_id = $1 AND lower(btrim(application_number)) = $2
     ORDER BY id LIMIT 1`,
    [key.student_id, key.number]
  );
  return result.rows[0]?.id ?? null;
}

async function upsertTarget(key) {
  if (key.student_id == null) return null;
  if (key.status === NOT_APPLIED) return findRowForExamYear(key, false);
  if (!key.number) return null;
  return (await findRowForNumber(key)) ?? (await findRowForExamYear(key, true));
}

// An applied save that claims a not_applied row without sending
// session_not_applied drops from it the sessions it now applies for.
// e2e-only: mirrors db-service#915's rules, exercised by Playwright, so unit coverage never sees it.
// fallow-ignore-next-line complexity
function releaseClaimedSessions(attrs, target, key) {
  if (target.application_status !== NOT_APPLIED || key.status === NOT_APPLIED) return attrs;
  if (Object.hasOwn(attrs, "session_not_applied") || !target.session_not_applied) return attrs;
  const sessions = Array.isArray(key.sessions) ? key.sessions.map(String) : [];
  const stored = target.session_not_applied;
  const remaining = Object.fromEntries(Object.entries(stored).filter(([session]) => !sessions.includes(session)));
  if (Object.keys(remaining).length === Object.keys(stored).length) return attrs;
  return { ...attrs, session_not_applied: Object.keys(remaining).length ? remaining : null };
}

// POST: create, or update the row the request describes (see the header).
// → { status: 200 | 201, body: record } | { status: 422, body: errors }
// e2e-only: mirrors db-service#915's rules, exercised by Playwright, so unit coverage never sees it.
// fallow-ignore-next-line complexity
async function createExamRecord(body, meta) {
  const key = {
    student_id: body.student_id ?? null,
    exam_id: body.exam_id ?? null,
    exam_year: body.exam_year ?? null,
    // A POST that names no status is applied.
    status: Object.hasOwn(body, "application_status") ? body.application_status : APPLIED,
    number: normAppNumber(body.application_number),
    sessions: body.sessions_applied,
  };
  const targetId = await upsertTarget(key);
  if (targetId !== null) {
    const target = await readExamRecord(targetId);
    let attrs = Object.hasOwn(body, "application_status") ? body : { ...body, application_status: APPLIED };
    attrs = releaseClaimedSessions(attrs, target, key);
    return updateExamRecord(targetId, attrs, meta);
  }

  const checked = examRecordChangeset(
    Object.fromEntries([...EXAM_RECORD_FIELDS.map((field) => [field, null]), ["application_status", APPLIED]]),
    body,
  );
  if (checked.errors) return unprocessable(checked.errors);
  const result = await pool.query(
    `INSERT INTO student_exam_record (${[...EXAM_RECORD_FIELDS, "inserted_at", "updated_at"].join(", ")})
     VALUES (${EXAM_RECORD_FIELDS.map((_, index) => `$${index + 1}`).join(", ")}, now(), now())
     RETURNING ${EXAM_RECORD_COLUMNS}`,
    EXAM_RECORD_FIELDS.map((field) => columnValue(field, checked.row[field]))
  );
  const record = result.rows[0];
  const changes = {};
  for (const field of HISTORY_TRACKED_FIELDS) {
    if (record[field] !== null && record[field] !== undefined) {
      changes[field] = [null, record[field]];
    }
  }
  if (record.application_password != null || record.application_password_ciphertext != null) {
    changes.application_password = "changed";
  }
  await writeHistory({
    student_exam_record_id: record.id,
    student_id: record.student_id,
    action: "created",
    source: meta.source,
    actor_email: meta.actorEmail,
    changes,
  });
  return { status: 201, body: record };
}

async function deleteExamRecord(id, meta) {
  const beforeRes = await pool.query(
    `SELECT ${EXAM_RECORD_COLUMNS} FROM student_exam_record WHERE id = $1`,
    [id]
  );
  const before = beforeRes.rows[0];
  if (!before) return false;

  await retireAllExamDocs(before, "registration_deleted", meta);
  await pool.query(`DELETE FROM student_exam_record WHERE id = $1`, [id]);

  const changes = {};
  for (const field of HISTORY_TRACKED_FIELDS) {
    if (before[field] !== null && before[field] !== undefined) {
      changes[field] = [before[field], null];
    }
  }
  await writeHistory({
    student_exam_record_id: before.id,
    student_id: before.student_id,
    action: "deleted",
    source: meta.source,
    actor_email: meta.actorEmail,
    changes,
  });
  return true;
}

async function insertDocument(body, meta) {
  const recordId = body.student_exam_record_id ?? null;
  const examSession = body.exam_session ?? null;
  let replacedId = null;

  if (recordId !== null) {
    const replaced = await pool.query(
      `UPDATE lms_student_documents
       SET deleted_at = now(), updated_at = now()
       WHERE student_exam_record_id = $1
         AND deleted_at IS NULL
         AND exam_session IS NOT DISTINCT FROM $2
       RETURNING id`,
      [recordId, examSession]
    );
    if (replaced.rows[0]) replacedId = Number(replaced.rows[0].id);
  }

  const result = await pool.query(
    `INSERT INTO lms_student_documents
       (student_id, document_type, pages, metadata, student_exam_record_id, exam_session, uploaded_by)
     VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6, $7)
     RETURNING ${DOCUMENT_COLUMNS}`,
    [
      body.student_id,
      body.document_type,
      JSON.stringify(body.pages ?? []),
      JSON.stringify(body.metadata ?? {}),
      recordId,
      examSession,
      body.uploaded_by,
    ]
  );
  const doc = result.rows[0];

  if (recordId !== null) {
    await writeHistory({
      student_exam_record_id: recordId,
      student_id: doc.student_id,
      action: replacedId !== null ? "document_replaced" : "document_added",
      source: meta.source,
      actor_email: meta.actorEmail ?? normString(doc.uploaded_by),
      document_id: doc.id,
      changes:
        replacedId !== null
          ? { document_id: Number(doc.id), replaced_document_id: replacedId, exam_session: doc.exam_session }
          : { document_id: Number(doc.id), exam_session: doc.exam_session },
    });
  }

  return doc;
}

async function softDeleteDocument(id, meta) {
  const existingRes = await pool.query(
    `SELECT ${DOCUMENT_COLUMNS} FROM lms_student_documents WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  const doc = existingRes.rows[0];
  await pool.query(
    `UPDATE lms_student_documents SET deleted_at = now(), updated_at = now() WHERE id = $1`,
    [id]
  );
  if (doc && doc.document_type === "exam_acknowledgement" && doc.student_exam_record_id !== null) {
    await writeHistory({
      student_exam_record_id: doc.student_exam_record_id,
      student_id: doc.student_id,
      action: "document_removed",
      source: meta.source,
      actor_email: meta.actorEmail,
      document_id: doc.id,
      changes: { document_id: Number(doc.id), exam_session: doc.exam_session },
    });
  }
}

// Edit Student's profile fields, by the table each is stored in. `grade` is not
// here: it is an enrollment, which this stub does not move.
const EDIT_USER_FIELDS = ["first_name", "last_name", "gender", "date_of_birth", "phone"];
const EDIT_STUDENT_FIELDS = [
  "category",
  "physically_handicapped",
  "stream",
  "board_stream",
  "father_name",
  "annual_family_income",
  "g10_board",
  "percentage_in_grade_10_math",
  "percentage_in_grade_10_science",
];

async function updateSentFields(table, id, body, editable) {
  const fields = editable.filter((field) => Object.hasOwn(body, field));
  if (fields.length === 0) return;
  const sets = fields.map((field, index) => `${field} = $${index + 2}`);
  // A cleared detail is stored as NULL, as the DB Service does.
  await pool.query(
    `UPDATE ${table} SET ${[...sets, "updated_at = now()"].join(", ")} WHERE id = $1`,
    [id, ...fields.map((field) => (body[field] === "" ? null : body[field]))]
  );
}

async function updateStudent(id, body) {
  const found = await pool.query(`SELECT user_id FROM student WHERE id = $1`, [id]);
  if (!found.rows[0]) return false;
  await updateSentFields(`"user"`, found.rows[0].user_id, body, EDIT_USER_FIELDS);
  await updateSentFields("student", id, body, EDIT_STUDENT_FIELDS);
  return true;
}

// --- exam_occurrence (db-service#915) ----------------------------------------
// The NVS Exams admin screen writes registration windows and new occurrences
// here. As db-service's ExamOccurrence changeset: the fields may come nested
// under `exam_occurrence`; dates are YYYY-MM-DD, "" or null clears one, and
// anything else is 422 "is invalid"; exam_id and year are required; Closes
// before Opens is 422 on registration_end_date; a second occurrence for the
// same exam, year and session (no session counting as 0, the table's unique
// index) is 422 on exam_id. Answers the occurrence with its dates as strings.

const OCCURRENCE_INTEGER_FIELDS = ["exam_id", "year", "exam_session"];
const OCCURRENCE_DATE_FIELDS = ["registration_start_date", "registration_end_date"];
const OCCURRENCE_COLUMNS =
  "id, exam_id, year, exam_session, registration_start_date::text AS registration_start_date, registration_end_date::text AS registration_end_date, session_date";
const OCCURRENCE_TAKEN = "already has an occurrence for this year and session";

// As Ecto casts a :date from `YYYY-MM-DD`: a real calendar day, leap years included.
function isCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function castOccurrenceInteger(value) {
  if (Number.isSafeInteger(value)) return value;
  return typeof value === "string" && /^-?\d+$/.test(value) ? Number(value) : undefined;
}

function occurrenceChangeset(base, body) {
  const params = body?.exam_occurrence ?? body ?? {};
  const attrs = { ...base };
  const errors = {};
  const addError = (field, message) => (errors[field] ??= []).push(message);

  for (const field of OCCURRENCE_INTEGER_FIELDS) {
    if (!(field in params)) continue;
    const value = params[field] === "" ? null : params[field];
    const cast = value === null ? null : castOccurrenceInteger(value);
    if (cast === undefined) addError(field, "is invalid");
    else attrs[field] = cast;
  }
  for (const field of OCCURRENCE_DATE_FIELDS) {
    if (!(field in params)) continue;
    const value = params[field] === "" ? null : params[field];
    if (value !== null && !isCalendarDate(value)) addError(field, "is invalid");
    else attrs[field] = value;
  }
  if ("session_date" in params) attrs.session_date = normString(params.session_date);

  for (const field of ["exam_id", "year"]) if (attrs[field] == null) addError(field, "can't be blank");
  const opens = attrs.registration_start_date;
  const closes = attrs.registration_end_date;
  if (opens && closes && closes < opens) {
    addError("registration_end_date", "cannot be earlier than registration_start_date");
  }
  return { attrs, errors };
}

/** An occurrence as the DB Service renders it: ids as JSON numbers (pg answers bigints as strings). */
function renderOccurrence(row) {
  return { ...row, id: Number(row.id), exam_id: row.exam_id == null ? null : Number(row.exam_id) };
}

/** The 422 for a database refusal the changeset declares a constraint for; else null. */
function occurrenceConstraintError(error) {
  if (error?.code === "23505") return [422, { errors: { exam_id: [OCCURRENCE_TAKEN] } }];
  if (error?.code === "23503") return [422, { errors: { exam_id: ["does not exist"] } }];
  return null;
}

async function createExamOccurrence(body) {
  const blank = { exam_id: null, year: null, exam_session: null, registration_start_date: null, registration_end_date: null, session_date: null };
  const { attrs, errors } = occurrenceChangeset(blank, body);
  if (Object.keys(errors).length > 0) return [422, { errors }];
  try {
    const { rows } = await pool.query(
      `INSERT INTO exam_occurrence (exam_id, year, exam_session, registration_start_date, registration_end_date, session_date, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4::date, $5::date, $6, now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')
       RETURNING ${OCCURRENCE_COLUMNS}`,
      [attrs.exam_id, attrs.year, attrs.exam_session, attrs.registration_start_date, attrs.registration_end_date, attrs.session_date]
    );
    return [201, renderOccurrence(rows[0])];
  } catch (error) {
    const refused = occurrenceConstraintError(error);
    if (refused) return refused;
    throw error;
  }
}

async function updateExamOccurrence(id, body) {
  const existing = await pool.query(`SELECT ${OCCURRENCE_COLUMNS} FROM exam_occurrence WHERE id = $1`, [id]);
  if (existing.rows.length === 0) return [404, { errors: { detail: "Not Found" } }];
  const base = renderOccurrence(existing.rows[0]);
  delete base.id;
  const { attrs, errors } = occurrenceChangeset(base, body);
  if (Object.keys(errors).length > 0) return [422, { errors }];
  try {
    const { rows } = await pool.query(
      `UPDATE exam_occurrence
          SET exam_id = $2, year = $3, exam_session = $4, registration_start_date = $5::date,
              registration_end_date = $6::date, session_date = $7, updated_at = now() AT TIME ZONE 'UTC'
        WHERE id = $1
        RETURNING ${OCCURRENCE_COLUMNS}`,
      [id, attrs.exam_id, attrs.year, attrs.exam_session, attrs.registration_start_date, attrs.registration_end_date, attrs.session_date]
    );
    return [200, renderOccurrence(rows[0])];
  } catch (error) {
    const refused = occurrenceConstraintError(error);
    if (refused) return refused;
    throw error;
  }
}

// [method, path pattern, handler(params, body, searchParams) → [status, body]]
const ROUTES = [
  ["POST", /^\/api\/student-exam-record$/, async (_params, body, searchParams) => {
    const saved = await createExamRecord(body, historyMeta(body, searchParams));
    return [saved.status, saved.body];
  }],
  ["PATCH", /^\/api\/student-exam-record\/(\d+)$/, async ([id], body, searchParams) => {
    const updated = await updateExamRecord(Number(id), body, historyMeta(body, searchParams));
    return [updated.status, updated.body];
  }],
  ["DELETE", /^\/api\/student-exam-record\/(\d+)$/, async ([id], body, searchParams) => {
    const deleted = await deleteExamRecord(Number(id), historyMeta(body, searchParams));
    return deleted ? [204, undefined] : [404, { errors: { detail: "Not Found" } }];
  }],
  ["POST", /^\/api\/exam_occurrence$/, async (_params, body) => createExamOccurrence(body)],
  ["PATCH", /^\/api\/exam_occurrence\/(\d+)$/, async ([id], body) => updateExamOccurrence(Number(id), body)],
  ["PUT", /^\/api\/exam_occurrence\/(\d+)$/, async ([id], body) => updateExamOccurrence(Number(id), body)],
  ["POST", /^\/api\/lms-student-document$/, async (_params, body, searchParams) => [
    201,
    await insertDocument(body, historyMeta(body, searchParams)),
  ]],
  ["DELETE", /^\/api\/lms-student-document\/(\d+)$/, async ([id], body, searchParams) => {
    await softDeleteDocument(Number(id), historyMeta(body, searchParams));
    return [204, undefined];
  }],
  ["PATCH", /^\/api\/lms\/students\/(\d+)\/update-with-enrollments$/, async ([id], body) =>
    (await updateStudent(Number(id), body))
      ? [200, { status: "updated" }]
      : [404, { error: { code: "not_found", message: "Student not found", fields: [] } }],
  ],
  ["POST", /^\/api\/lms\/students\/bulk-create-with-enrollments$/, async (_params, { rows }) => [
    200,
    {
      results: rows.map(({ row_number, student_id }) => ({
        row_number,
        status: "created",
        generated_student_id: student_id,
      })),
    },
  ]],
];

// --- Fake KMS (JSON 1.1 protocol: the operation is in X-Amz-Target) --------

function sendKms(res, status, body) {
  res.writeHead(status, { "content-type": "application/x-amz-json-1.1" });
  res.end(JSON.stringify(body));
}

function sameContext(a = {}, b = {}) {
  return JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
}

function fakeKms(target, body) {
  if (target === "TrentService.Encrypt") {
    const sealed = { k: body.KeyId, c: body.EncryptionContext ?? {}, p: body.Plaintext };
    return [200, { KeyId: body.KeyId, CiphertextBlob: Buffer.from(JSON.stringify(sealed)).toString("base64") }];
  }
  if (target === "TrentService.Decrypt") {
    let sealed = null;
    try {
      sealed = JSON.parse(Buffer.from(body.CiphertextBlob, "base64").toString("utf8"));
    } catch {
      sealed = null;
    }
    if (!sealed || sealed.k !== body.KeyId || !sameContext(sealed.c, body.EncryptionContext)) {
      return [400, { __type: "InvalidCiphertextException", message: "fake KMS: wrong key or context" }];
    }
    return [200, { KeyId: sealed.k, Plaintext: sealed.p }];
  }
  return [400, { __type: "UnsupportedOperationException", message: `fake KMS: ${target}` }];
}

async function routeKms(req, res) {
  const body = await readBody(req);
  const target = String(req.headers["x-amz-target"] ?? "");
  // Only the operation is kept: never the plaintext or the ciphertext.
  requests.push({ method: req.method, path: "/kms", body: { target } });
  return sendKms(res, ...fakeKms(target, body));
}

function inspect(req, res, pathname) {
  if (pathname === "/__health") return send(res, 200, { ok: true });
  if (req.method === "DELETE") requests.length = 0;
  return send(res, 200, requests);
}

// e2e-only: exercised by Playwright, so unit coverage never sees it.
// fallow-ignore-next-line complexity
async function route(req, res) {
  const { pathname, searchParams } = new URL(req.url, `http://localhost:${PORT}`);
  if (pathname === "/__health" || pathname === "/__requests") return inspect(req, res, pathname);
  if (pathname === "/kms" || pathname.startsWith("/kms/")) return routeKms(req, res);
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(res, 401, { error: "Unauthorized" });

  const body = ["POST", "PATCH", "PUT"].includes(req.method) ? await readBody(req) : null;
  requests.push({ method: req.method, path: pathname, body });
  for (const [method, pattern, handle] of ROUTES) {
    const match = req.method === method ? pattern.exec(pathname) : null;
    if (match) return send(res, ...(await handle(match.slice(1), body, searchParams)));
  }
  return send(res, 404, { errors: { detail: "Not Found" } });
}

http
  .createServer((req, res) => {
    route(req, res).catch((error) => {
      console.error("[db-service stub]", error instanceof Error ? error.message : error);
      send(res, 500, { errors: { detail: "Internal Server Error" } });
    });
  })
  .listen(PORT, () => console.log(`[db-service stub] listening on ${PORT}`));
