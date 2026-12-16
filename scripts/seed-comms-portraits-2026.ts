// fallow-ignore-file code-duplication
/**
 * Last updated: 2026-12-14. One-off script: if centre photos (comms_photos)
 * have moved on since this date, review/update it before running.
 *
 * Seeds the 2026 placement portraits (shot by Comms, handed over in
 * gs://af-memento-photos-2026 and copied to S3 on 14 Dec 2026) into
 * comms_photos as student portraits, source "seed-2026", source_ref = the
 * Drive file id.
 *
 * Input: s3://<bucket>/<prefix>/photos/seed-2026/manifest.csv (columns
 * student_id [programme ID], drive_file_id, variant, mime_type, byte_size, md5,
 * width, height, match) and each file at photos/seed-2026/photos/<drive_file_id>.
 *
 * Per row: copy the file to photos/<uuid>.<ext>, check its md5, make a 400px
 * JPEG preview with macOS `sips` (skipped where sips is missing), insert the row.
 * The School is the student's current School; a student with none is reported
 * and skipped (pick their School in the LMS by hand).
 *
 * Idempotent: a drive file already seeded (even if since deleted) is skipped,
 * and so is a student/variant that already has a live portrait (an LMS upload
 * wins over the seed).
 *
 * Dry run (default) reads only. Usage:
 *   npx ts-node --compiler-options '{"module":"CommonJS"}' scripts/seed-comms-portraits-2026.ts --env-file=.env.local
 *   … --env-file=.env.production --uploaded-by=<your email> --apply [--limit=3]
 */
import { execFileSync } from "child_process";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as dotenv from "dotenv";
import { Pool } from "pg";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const SOURCE = "seed-2026";
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" };
const VARIANTS = new Set(["colour", "bnw", "cutout"]);

type Row = {
  student_id: string;
  drive_file_id: string;
  variant: string;
  mime_type: string;
  md5: string;
  width: string;
  height: string;
};

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

function parseCsv(text: string): Row[] {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const cols = header.split(",");
  return lines.map((line) => {
    const cells = line.split(",");
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""])) as Row;
  });
}

// fallow-ignore-next-line complexity
async function main() {
  const apply = process.argv.includes("--apply");
  dotenv.config({ path: arg("env-file") ?? ".env.local" });
  const uploadedBy = (arg("uploaded-by") ?? "").trim().toLowerCase();
  if (apply && !uploadedBy) throw new Error("--uploaded-by=<email> is required with --apply");
  const limit = arg("limit") ? Number(arg("limit")) : Infinity;

  const bucket = process.env.S3_DOCS_BUCKET!;
  const prefix = process.env.S3_DOCS_PREFIX!;
  if (!bucket || !prefix) throw new Error("S3_DOCS_BUCKET / S3_DOCS_PREFIX not set");
  const s3 = new S3Client({
    region: process.env.S3_DOCS_REGION || "ap-south-1",
    credentials: {
      accessKeyId: process.env.S3_DOCS_ACCESS_KEY_ID || "",
      secretAccessKey: process.env.S3_DOCS_SECRET_ACCESS_KEY || "",
    },
  });
  const pool = new Pool({
    host: process.env.DATABASE_HOST,
    port: parseInt(process.env.DATABASE_PORT || "5432"),
    user: process.env.DATABASE_USER,
    password: process.env.DATABASE_PASSWORD,
    database: process.env.DATABASE_NAME,
    ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false },
    max: 2,
  });

  const seedDir = `${prefix}/photos/seed-2026`;
  const manifest = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: `${seedDir}/manifest.csv` }));
  const rows = parseCsv(await manifest.Body!.transformToString());
  const hasSips = (() => {
    try {
      execFileSync("which", ["sips"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "seed-portraits-"));
  const tally: Record<string, number> = {};
  const note = (outcome: string) => (tally[outcome] = (tally[outcome] ?? 0) + 1);
  let done = 0;

  try {
    for (const row of rows) {
      if (done >= limit) break;
      if (!VARIANTS.has(row.variant) || !EXT[row.mime_type] || !/^[0-9a-f]{32}$/.test(row.md5)) {
        note("bad_manifest_row");
        continue;
      }
      const seeded = await pool.query(`SELECT 1 FROM comms_photos WHERE source = $1 AND source_ref = $2`, [SOURCE, row.drive_file_id]);
      if (seeded.rowCount) {
        note("already_seeded");
        continue;
      }
      // Filed like a School-page upload: the student's one School, and their
      // one active centre there when they have exactly one (centre staff then
      // see it). Several Schools: skipped for a person to file by hand.
      const students = await pool.query<{ id: string; school_ids: string[]; centre_ids: string[] }>(
        `SELECT s.id,
           ARRAY(SELECT DISTINCT g.child_id FROM group_user gu JOIN "group" g ON g.id = gu.group_id AND g.type = 'school'
                 WHERE gu.user_id = s.user_id) AS school_ids,
           ARRAY(SELECT DISTINCT cs.centre_id FROM centre_students cs JOIN centres c ON c.id = cs.centre_id
                 WHERE cs.user_id = s.user_id AND c.is_active
                   AND c.school_id IN (SELECT g.child_id FROM group_user gu JOIN "group" g ON g.id = gu.group_id AND g.type = 'school'
                                       WHERE gu.user_id = s.user_id)) AS centre_ids
         FROM student s WHERE s.student_id = $1`,
        [row.student_id],
      );
      if (students.rowCount !== 1) {
        note(students.rowCount ? "ambiguous_student" : "student_not_found");
        continue;
      }
      const { id: studentPk, school_ids: schoolIds, centre_ids: centreIds } = students.rows[0];
      if (schoolIds.length !== 1) {
        note(schoolIds.length ? "several_schools" : "no_current_school");
        continue;
      }
      const schoolId = schoolIds[0];
      const centreId = centreIds.length === 1 ? centreIds[0] : null;
      const live = await pool.query(
        `SELECT 1 FROM comms_photos WHERE student_id = $1 AND variant = $2 AND kind = 'student_portrait' AND deleted_at IS NULL`,
        [studentPk, row.variant],
      );
      if (live.rowCount) {
        note("portrait_already_there");
        continue;
      }
      if (!apply) {
        note("would_seed");
        done++;
        continue;
      }

      const fileId = randomUUID();
      const s3Key = `${prefix}/photos/${fileId}.${EXT[row.mime_type]}`;
      await s3.send(
        new CopyObjectCommand({
          Bucket: bucket,
          Key: s3Key,
          CopySource: `${bucket}/${seedDir}/photos/${row.drive_file_id}`,
          ContentType: row.mime_type,
          MetadataDirective: "REPLACE",
        }),
      );
      const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: s3Key }));
      const etag = (head.ETag ?? "").replace(/"/g, "");
      if (etag !== row.md5) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: s3Key }));
        note("md5_mismatch_skipped");
        continue;
      }

      let previewKey: string | null = null;
      if (hasSips) {
        const original = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: s3Key }));
        const src = path.join(tmp, `${fileId}.${EXT[row.mime_type]}`);
        const out = path.join(tmp, `${fileId}.preview.jpg`);
        fs.writeFileSync(src, Buffer.from(await original.Body!.transformToByteArray()));
        execFileSync("sips", ["-s", "format", "jpeg", "-Z", "400", src, "--out", out], { stdio: "ignore" });
        previewKey = `${prefix}/photos/preview/${fileId}.jpg`;
        await s3.send(
          new PutObjectCommand({ Bucket: bucket, Key: previewKey, Body: fs.readFileSync(out), ContentType: "image/jpeg" }),
        );
        fs.rmSync(src);
        fs.rmSync(out);
      }

      await pool.query(
        `INSERT INTO comms_photos (kind, school_id, centre_id, student_id, variant, s3_key, preview_key, md5, mime_type,
           byte_size, width, height, source, source_ref, uploaded_by_email, inserted_at, updated_at)
         VALUES ('student_portrait', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
           now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC')`,
        [schoolId, centreId, studentPk, row.variant, s3Key, previewKey, row.md5, row.mime_type, head.ContentLength ?? 0,
          Number(row.width) || null, Number(row.height) || null, SOURCE, row.drive_file_id, uploadedBy],
      );
      note("seeded");
      done++;
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    await pool.end();
  }

  // Counts only: no student ids in the output.
  console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", rows: rows.length, previews: hasSips, ...tally }, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
