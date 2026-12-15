// A stand-in for the DB Service during e2e runs, so no spec ever reaches a
// real one, and server code that writes through it can run end to end. It
// implements what the Blended Learning JEE form and Exams tab journeys hit,
// against the e2e database, the way the DB Service does:
//
//   POST   /api/student-exam-record       create or upsert on (student_id, application_number)
//   PATCH  /api/student-exam-record/:id   update only the keys sent + retire acknowledgements
//   DELETE /api/student-exam-record/:id   retire acknowledgements + delete + history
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
// Ecto changeset validation errors (e.g. refusing student_id changes with live
// docs or invalid exam_session values), or GET /api/lms-student-document.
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
  "application_password",
  "application_password_ciphertext",
  "exam_year",
  "sessions_applied",
];
const HISTORY_TRACKED_FIELDS = [
  "student_id",
  "exam_id",
  "application_number",
  "exam_year",
  "sessions_applied",
];
const EXAM_RECORD_COLUMNS =
  "id, student_id, exam_id, application_number, application_password, application_password_ciphertext, exam_year, sessions_applied";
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

function buildUpdateChanges(before, updated, fields) {
  const changes = {};
  for (const field of HISTORY_TRACKED_FIELDS) {
    if (!fields.includes(field)) continue;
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

async function updateExamRecord(id, body, meta) {
  const beforeRes = await pool.query(
    `SELECT ${EXAM_RECORD_COLUMNS} FROM student_exam_record WHERE id = $1`,
    [id]
  );
  const before = beforeRes.rows[0];
  if (!before) return null;

  const fields = castFields(body);
  const sets = fields.map((field, index) => `${field} = $${index + 2}`);
  const result = await pool.query(
    `UPDATE student_exam_record SET ${[...sets, "updated_at = now()"].join(", ")}
     WHERE id = $1 RETURNING ${EXAM_RECORD_COLUMNS}`,
    [id, ...fields.map((field) => body[field])]
  );
  const updated = result.rows[0];
  if (!updated) return null;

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

  // Mirror db-service retirement precedence: exam_id > set exam_year > real number > sessions.
  if (fields.includes("exam_id") && Number(before.exam_id) !== Number(updated.exam_id)) {
    await retireAllExamDocs(updated, "exam_changed", meta);
  } else if (
    fields.includes("exam_year") &&
    before.exam_year !== null &&
    updated.exam_year !== before.exam_year
  ) {
    await retireAllExamDocs(updated, "year_changed", meta);
  } else if (
    fields.includes("application_number") &&
    normAppNumber(before.application_number) !== normAppNumber(updated.application_number)
  ) {
    await retireAllExamDocs(updated, "application_number_changed", meta);
  } else if (
    fields.includes("sessions_applied") &&
    !sameJsonValue(before.sessions_applied, updated.sessions_applied)
  ) {
    await retireDocsOutsideSessions(updated, updated.sessions_applied, meta);
  }

  return updated;
}

async function createExamRecord(body, meta) {
  const existing = await pool.query(
    `SELECT id FROM student_exam_record WHERE student_id = $1 AND application_number = $2`,
    [body.student_id, body.application_number]
  );
  if (existing.rows[0]) {
    return { status: 200, record: await updateExamRecord(existing.rows[0].id, body, meta) };
  }
  const fields = castFields(body);
  const result = await pool.query(
    `INSERT INTO student_exam_record (${[...fields, "inserted_at", "updated_at"].join(", ")})
     VALUES (${fields.map((_, index) => `$${index + 1}`).join(", ")}, now(), now())
     RETURNING ${EXAM_RECORD_COLUMNS}`,
    fields.map((field) => body[field])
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
  return { status: 201, record };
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

// [method, path pattern, handler(params, body, searchParams) → [status, body]]
const ROUTES = [
  ["POST", /^\/api\/student-exam-record$/, async (_params, body, searchParams) => {
    const created = await createExamRecord(body, historyMeta(body, searchParams));
    return [created.status, created.record];
  }],
  ["PATCH", /^\/api\/student-exam-record\/(\d+)$/, async ([id], body, searchParams) => {
    const updated = await updateExamRecord(Number(id), body, historyMeta(body, searchParams));
    return updated ? [200, updated] : [404, { errors: { detail: "Not Found" } }];
  }],
  ["DELETE", /^\/api\/student-exam-record\/(\d+)$/, async ([id], body, searchParams) => {
    const deleted = await deleteExamRecord(Number(id), historyMeta(body, searchParams));
    return deleted ? [204, undefined] : [404, { errors: { detail: "Not Found" } }];
  }],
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

  const body = req.method === "POST" || req.method === "PATCH" ? await readBody(req) : null;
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
