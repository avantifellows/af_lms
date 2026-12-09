/**
 * Last updated: 2026-12-09. One-off script: if the documents feature has moved
 * on since this date, review/update it before running. Runbook:
 * .mex/patterns/import-comms-portraits.md.
 *
 * Bulk-load Communications-team portraits into the LMS Documents store as
 * `comms_portrait` documents: its bytes in S3 under buildKey(), its row written
 * through the DB Service (never straight to Postgres). Not `student_photograph`:
 * that is the centre's own photo, which the Documents tab's completeness check
 * counts and staff upload by hand. `comms_portrait` stays out of the upload
 * picker and the completeness count (OTHER_DOCUMENT_TYPE_LABELS).
 *
 * First use: the 2026 placement portraits (one Drive folder, several variants
 * per student: colour original, black-and-white, background-removed cutout).
 * Every variant is loaded as its own document so a person can pick the one they
 * want; `metadata.variant` says which is which.
 *
 * Differences from the Documents tab, on purpose:
 *   - Full resolution. The browser downscales a photo before upload; this
 *     script keeps the original pixels. The tab's 10 MB raw-photo limit is
 *     still applied, and a larger file is skipped and reported, not resized.
 *   - Metadata stripped losslessly (src/lib/image-metadata.ts): EXIF, XMP, IPTC and
 *     comments go, which carry GPS and capture time from the camera. The tab
 *     gets the same effect by re-encoding in the browser. JPEG and PNG only.
 *   - Idempotent. A file whose source id is already on one of the student's
 *     portraits (metadata.source_file_id) is skipped, so a re-run after a
 *     partial failure only loads what is missing.
 *
 * Input (kept out of git: it lists students):
 *   --manifest  CSV with columns student_id, source_file_id (or drive_file_id),
 *               variant, mime_type, md5. student_id is student.student_id (the
 *               programme ID), not student.id.
 *   --photos-dir  a folder holding each file as <source_file_id>, original bytes.
 *
 * Dry-run (default) reads the DB and the DB Service and writes nothing.
 *
 * Usage:
 *   npm run photos:import -- --manifest=/path/manifest.csv --photos-dir=/path/photos
 *   npm run photos:import -- ... --env=production --uploaded-by=you@avantifellows.org --apply
 *   npm run photos:import -- ... --apply --limit=3        # a trial on the first three files
 *   npm run photos:import -- ... --results=/path/out.csv  # where the per-file outcome goes
 *
 * Use --env=<name> (reads .env.<name>). --env-file=<path> also works when the
 * script is run directly with ts-node, but through `npm run` Node takes
 * --env-file for itself and fails before the script starts.
 */
import { createHash, randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
import { ImageMetadataError, stripImageMetadata } from "../src/lib/image-metadata";

const DOCUMENT_TYPE = "comms_portrait";
const SOURCE_DEFAULT = "comms-2026-placement-portraits";
// Same ceiling as the Documents tab (src/lib/document-upload.ts). Formats are
// the two stripImageMetadata can clean without re-encoding.
const MAX_PHOTO_SIZE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIMES = new Set(["image/jpeg", "image/png"]);
// Everything the DB lookup, the DB Service and S3 need. Checked before any
// call: without it pg silently falls back to localhost and fails obscurely.
export const REQUIRED_ENV = [
  "DATABASE_HOST",
  "DATABASE_USER",
  "DATABASE_PASSWORD",
  "DATABASE_NAME",
  "DB_SERVICE_URL",
  "DB_SERVICE_TOKEN",
  "S3_DOCS_BUCKET",
  "S3_DOCS_PREFIX",
  "S3_DOCS_ACCESS_KEY_ID",
  "S3_DOCS_SECRET_ACCESS_KEY",
];

export function missingEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return REQUIRED_ENV.filter((k) => !env[k]?.trim());
}

interface Cli {
  mode: "dry-run" | "apply";
  envFile: string;
  manifest: string;
  photosDir: string;
  uploadedBy: string;
  source: string;
  limit: number | null;
  results: string | null;
}

function parseArgs(argv: string[]): Cli {
  const o: Cli = {
    mode: "dry-run",
    envFile: ".env.local",
    manifest: "",
    photosDir: "",
    uploadedBy: "",
    source: SOURCE_DEFAULT,
    limit: null,
    results: null,
  };
  for (const a of argv) {
    if (a === "--") continue;
    else if (a === "--apply") o.mode = "apply";
    else if (a === "--dry-run") o.mode = "dry-run";
    else if (a.startsWith("--env=")) o.envFile = `.env.${a.slice(6)}`;
    else if (a.startsWith("--env-file=")) o.envFile = a.slice(11);
    else if (a.startsWith("--manifest=")) o.manifest = a.slice(11);
    else if (a.startsWith("--photos-dir=")) o.photosDir = a.slice(13);
    else if (a.startsWith("--uploaded-by=")) o.uploadedBy = a.slice(14);
    else if (a.startsWith("--source=")) o.source = a.slice(9);
    else if (a.startsWith("--limit=")) o.limit = Number.parseInt(a.slice(8), 10);
    else if (a.startsWith("--results=")) o.results = a.slice(10);
    else throw new Error(`Unknown argument: ${a}`);
  }
  if (!o.manifest || !o.photosDir) throw new Error("--manifest and --photos-dir are required");
  if (o.mode === "apply" && !/^[^@\s]+@[^@\s]+$/.test(o.uploadedBy)) {
    throw new Error("--apply needs --uploaded-by=<your email> (stored as uploaded_by on every row)");
  }
  if (o.limit !== null && !(o.limit > 0)) throw new Error("--limit must be a positive integer");
  return o;
}

export interface ManifestRow {
  studentId: string;
  sourceFileId: string;
  variant: string;
  mimeType: string;
  md5: string;
}

// The manifest holds IDs and short codes only, so a plain split is enough; a
// quoted field (a comma inside a value) is refused rather than misread.
export function parseManifest(csv: string): ManifestRow[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new Error("manifest is empty");
  const header = lines[0].split(",").map((h) => h.trim());
  const col = (name: string, alt?: string) => {
    const i = header.indexOf(name);
    if (i >= 0) return i;
    const j = alt ? header.indexOf(alt) : -1;
    if (j >= 0) return j;
    throw new Error(`manifest has no ${name} column`);
  };
  const c = {
    studentId: col("student_id"),
    sourceFileId: col("source_file_id", "drive_file_id"),
    variant: col("variant"),
    mimeType: col("mime_type"),
    md5: col("md5"),
  };
  return lines.slice(1).map((line, n) => {
    if (line.includes('"')) throw new Error(`manifest line ${n + 2}: quoted fields are not supported`);
    const f = line.split(",").map((v) => v.trim());
    const row = {
      studentId: f[c.studentId] ?? "",
      sourceFileId: f[c.sourceFileId] ?? "",
      variant: f[c.variant] ?? "",
      mimeType: f[c.mimeType] ?? "",
      md5: (f[c.md5] ?? "").toLowerCase(),
    };
    if (!row.studentId || !row.sourceFileId) throw new Error(`manifest line ${n + 2}: student_id and source_file_id are required`);
    if (!/^[0-9a-f]{32}$/.test(row.md5)) throw new Error(`manifest line ${n + 2}: md5 is required (32 hex characters)`);
    if (!/^[A-Za-z0-9_-]+$/.test(row.sourceFileId)) throw new Error(`manifest line ${n + 2}: bad source_file_id`);
    return row;
  });
}

type Outcome =
  | "uploaded"
  | "would_upload"
  | "already_loaded"
  | "unknown_student"
  | "missing_file"
  | "md5_mismatch"
  | "too_large"
  | "bad_mime"
  | "bad_image"
  | "failed"
  | "uncertain";

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  const envPath = path.resolve(process.cwd(), cli.envFile);
  if (!fs.existsSync(envPath)) throw new Error(`env file not found: ${envPath}`);
  dotenv.config({ path: envPath });
  const missing = missingEnv();
  if (missing.length) throw new Error(`${cli.envFile} is missing: ${missing.join(", ")}`);
  // Imported after dotenv: the pool and the S3 client read env when built.
  const { query } = await import("../src/lib/db");
  const { uploadDocumentPages, deleteDocumentObjects } = await import("../src/lib/s3");
  const { listDocuments, createDocument, DbServiceError, DbServiceConfigError } = await import(
    "../src/lib/db-service-documents"
  );

  let rows = parseManifest(fs.readFileSync(cli.manifest, "utf8"));
  if (cli.limit) rows = rows.slice(0, cli.limit);
  console.log(`${cli.mode.toUpperCase()} — ${rows.length} file(s), env ${cli.envFile}, source "${cli.source}"`);

  const programmeIds = [...new Set(rows.map((r) => r.studentId))];
  const found = await query<{ id: number; student_id: string }>(
    "SELECT id, student_id FROM student WHERE student_id = ANY($1)",
    [programmeIds],
  );
  const byProgrammeId = new Map<string, number[]>();
  for (const r of found) byProgrammeId.set(r.student_id, [...(byProgrammeId.get(r.student_id) ?? []), r.id]);

  // School and current batch per matched student, printed in the dry run so a
  // wrong programme ID in the manifest shows up before a photo lands on the
  // wrong child. Same joins as getStudentSchool (src/lib/permissions.ts).
  const placement = new Map<number, string>();
  if (found.length) {
    const rowsP = await query<{ id: number; school: string | null; batch: string | null }>(
      `SELECT s.id,
              (SELECT sch.name FROM group_user gu
                 JOIN "group" g ON g.id = gu.group_id AND g.type = 'school'
                 JOIN school sch ON sch.id = g.child_id
                WHERE gu.user_id = s.user_id LIMIT 1) AS school,
              (SELECT string_agg(b.name, ' + ' ORDER BY b.name) FROM enrollment_record er
                 JOIN batch b ON b.id = er.group_id
                WHERE er.user_id = s.user_id AND er.group_type = 'batch' AND er.is_current = true) AS batch
         FROM student s WHERE s.id = ANY($1)`,
      [found.map((r) => r.id)],
    );
    for (const r of rowsP) placement.set(r.id, `${r.school ?? "no school"} · ${r.batch ?? "no current batch"}`);
  }

  // When the DB Service's answer leaves it unclear whether the row was saved,
  // look before deleting: a timeout after a commit must not leave a row that
  // points at a deleted S3 object (every re-run would then skip it as loaded).
  const rowExists = async (studentPk: number, s3Key: string) =>
    (
      await query<{ id: number }>(
        `SELECT id FROM lms_student_documents
          WHERE student_id = $1 AND document_type = $2 AND pages @> $3::jsonb LIMIT 1`,
        [studentPk, DOCUMENT_TYPE, JSON.stringify([{ s3_key: s3Key }])],
      )
    ).length > 0;

  const outcomes: { row: ManifestRow; outcome: Outcome; documentId?: number; detail?: string }[] = [];
  const loadedByStudent = new Map<number, Set<string>>();

  for (const row of rows) {
    const record = (outcome: Outcome, extra: { documentId?: number; detail?: string } = {}) =>
      outcomes.push({ row, outcome, ...extra });

    const pks = byProgrammeId.get(row.studentId) ?? [];
    if (pks.length !== 1) {
      record("unknown_student", { detail: pks.length ? `${pks.length} students share this ID` : "no such student" });
      continue;
    }
    const studentPk = pks[0];

    if (!loadedByStudent.has(studentPk)) {
      const docs = await listDocuments(studentPk);
      loadedByStudent.set(
        studentPk,
        new Set(
          docs
            .filter((d) => d.document_type === DOCUMENT_TYPE && !d.deleted_at)
            .map((d) => String(d.metadata?.source_file_id ?? ""))
            .filter(Boolean),
        ),
      );
    }
    const loaded = loadedByStudent.get(studentPk)!;
    if (loaded.has(row.sourceFileId)) {
      record("already_loaded");
      continue;
    }

    const file = path.join(cli.photosDir, row.sourceFileId);
    if (!fs.existsSync(file)) {
      record("missing_file");
      continue;
    }
    const original = fs.readFileSync(file);
    if (createHash("md5").update(original).digest("hex") !== row.md5) {
      record("md5_mismatch");
      continue;
    }
    if (!ALLOWED_MIMES.has(row.mimeType)) {
      record("bad_mime", { detail: row.mimeType });
      continue;
    }
    if (original.byteLength > MAX_PHOTO_SIZE_BYTES) {
      record("too_large", { detail: `${(original.byteLength / 1048576).toFixed(1)} MB` });
      continue;
    }
    let buffer: Buffer;
    try {
      buffer = stripImageMetadata(original, row.mimeType);
    } catch (err) {
      if (!(err instanceof ImageMetadataError)) throw err;
      record("bad_image", { detail: err.message });
      continue;
    }
    if (cli.mode === "dry-run") {
      record("would_upload", { detail: placement.get(studentPk) });
      continue;
    }

    let pages;
    try {
      pages = await uploadDocumentPages({
        studentId: studentPk,
        documentType: DOCUMENT_TYPE,
        documentUuid: randomUUID(),
        pages: [{ buffer, mimeType: row.mimeType, pageNumber: 1 }],
      });
    } catch (err) {
      console.error(`S3 upload failed for ${row.sourceFileId}:`, err);
      record("failed", { detail: "s3 upload" });
      continue;
    }
    try {
      const doc = await createDocument(
        {
          student_id: studentPk,
          document_type: DOCUMENT_TYPE,
          pages,
          metadata: { source: cli.source, source_file_id: row.sourceFileId, variant: row.variant, md5: row.md5 },
          uploaded_by: cli.uploadedBy,
        },
        { source: "import-student-photographs", actorEmail: cli.uploadedBy },
      );
      loaded.add(row.sourceFileId);
      record("uploaded", { documentId: doc.id });
    } catch (err) {
      // Mirrors store-exam-acknowledgement.ts. A definite refusal (config
      // error, 4xx) means no row: delete the object. A gateway status or a
      // network/timeout error may still commit: keep the object, report it.
      // Anything else (500, unparseable body): delete only if no row exists.
      const keys = pages.map((p) => p.s3_key);
      const definite =
        err instanceof DbServiceConfigError ||
        (err instanceof DbServiceError && err.status >= 400 && err.status < 500);
      const gateway = !(err instanceof DbServiceError) || [502, 503, 504].includes(err.status);
      console.error(`DB Service write failed for ${row.sourceFileId}:`, err);
      if (definite) {
        await deleteDocumentObjects(keys);
        record("failed", { detail: "db-service refused" });
      } else if (!(err instanceof DbServiceConfigError) && gateway) {
        record("uncertain", { detail: `kept ${keys.join(" ")}; re-run after checking the student's documents` });
      } else {
        let exists: boolean | null = null;
        try {
          exists = await rowExists(studentPk, keys[0]);
        } catch (lookupErr) {
          console.error("Could not check whether the row was saved; keeping the S3 object:", lookupErr);
        }
        if (exists === false) {
          await deleteDocumentObjects(keys);
          record("failed", { detail: "db-service error, no row" });
        } else if (exists) {
          loaded.add(row.sourceFileId);
          record("uploaded", { detail: "saved despite an error response" });
        } else {
          record("uncertain", { detail: `kept ${keys.join(" ")}` });
        }
      }
    }
    const done = outcomes.filter((o) => o.outcome === "uploaded").length;
    if (done % 25 === 0) console.log(`  ${done} uploaded…`);
  }

  const tally = new Map<string, number>();
  for (const o of outcomes) tally.set(o.outcome, (tally.get(o.outcome) ?? 0) + 1);
  console.log("\nOutcome per file:");
  for (const [k, v] of [...tally].sort()) console.log(`  ${k.padEnd(16)} ${v}`);
  const students = new Set(
    outcomes.filter((o) => o.outcome === "uploaded" || o.outcome === "would_upload").map((o) => o.row.studentId),
  );
  console.log(`  students covered  ${students.size}`);
  for (const o of outcomes.filter((x) => !["uploaded", "would_upload", "already_loaded"].includes(x.outcome))) {
    console.log(`  ${o.outcome}: ${o.row.studentId} ${o.row.sourceFileId}${o.detail ? ` (${o.detail})` : ""}`);
  }
  if (cli.mode === "dry-run") {
    // One line per student: check each school/batch against who the photo shows.
    const seen = new Set<string>();
    console.log("\nStudents to receive photos (check the school and batch):");
    for (const o of outcomes.filter((x) => x.outcome === "would_upload")) {
      if (seen.has(o.row.studentId)) continue;
      seen.add(o.row.studentId);
      console.log(`  ${o.row.studentId}  ${o.detail ?? ""}`);
    }
  }

  if (cli.results) {
    const lines = ["student_id,source_file_id,variant,outcome,document_id,detail"];
    for (const o of outcomes) {
      const detail = (o.detail ?? "").replace(/[",\r\n]/g, ";");
      lines.push([o.row.studentId, o.row.sourceFileId, o.row.variant, o.outcome, o.documentId ?? "", detail].join(","));
    }
    fs.writeFileSync(cli.results, lines.join("\n") + "\n");
    console.log(`\nPer-file results: ${cli.results}`);
  }
  if (tally.get("failed") || tally.get("uncertain")) process.exitCode = 1;
}

if (require.main === module) {
  main()
    .then(() => process.exit(process.exitCode ?? 0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
