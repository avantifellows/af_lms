---
name: import-comms-portraits
description: Load the Communications team's student portraits (colour / B&W / cutout) into the LMS as `comms_portrait` documents with the operator script, and how to build its manifest. Use for the first load of a shoot and for each re-run as more photos get named.
triggers:
  - "comms portrait"
  - "comms_portrait"
  - "student portraits"
  - "photos:import"
  - "import-student-photographs"
  - "get_student_photos"
  - "memento photos"
edges:
  - target: patterns/db-service-write.md
    condition: for why the row goes through the DB Service and how its errors are classified
  - target: context/setup.md
    condition: for the .env files the script reads credentials from
last_updated: 2026-12-09
---

# Import Communications portraits

## Context
The Communications team photographs students (the first shoot was the 2026 placement portraits) and
keeps the files in a Drive folder, usually several variants per student: a colour original, a
black-and-white version and a background-removed cutout (PNG). `scripts/import-student-photographs.ts`
(`npm run photos:import`) stores each file as its own `comms_portrait` document:

- the bytes go to S3 under `buildKey()`
- the row goes through `POST /lms-student-document` on the DB Service
- `metadata` is `{source, source_file_id, variant, md5}`

The MCP tool `get_student_photos` (`src/lib/mcp/student-photos.ts`) returns a student's portraits.
For a student with no portraits, it falls back to the centre's own `student_photograph`.

`comms_portrait` is deliberately not `student_photograph`. That type is the centre's own photo, which
the Documents tab's completeness check counts (`src/lib/data-completeness.ts`, from `DOCUMENT_TYPES`).
`comms_portrait` lives in `OTHER_DOCUMENT_TYPE_LABELS`, so:

- it gets a label in the Documents list
- it stays out of the upload picker and the completeness count

The DB Service accepts any `document_type` of 1–64 characters, so a new type needs no migration.

Product decisions (Akshay, 9 Dec 2026):

- **No consent gate.** The tool returns portraits whether or not a media consent form is on file.
- **All three variants** live in the LMS.
- **The fallback** to the centre photo is wanted.

## What the script does to each file
- **Checks the md5** against the manifest. md5 is required.
- **Checks the format and size:** JPEG or PNG only, under the Documents tab's 10 MB limit. A larger
  file is skipped, not resized. Cutouts are the usual casualty.
- **Strips metadata losslessly** with `stripImageMetadata` in `src/lib/image-metadata.ts`:
  - JPEG loses its EXIF, XMP, IPTC and comment segments.
  - PNG loses its `eXIf`, text and time chunks.
  - Pixels and the ICC colour profile are kept.
  - This matters because camera EXIF carries GPS and capture time: on the 2026 shoot, 212 of 548
    files had GPS.
  - A JPEG whose EXIF says it is rotated (orientation ≠ 1) is refused as `bad_image`, because
    without the tag it would display sideways. Re-export it upright.
- **Skips files already loaded.** A file whose `source_file_id` is already on the student is skipped,
  so a re-run only loads what is missing.
- **Classifies DB Service failures** the same way as `store-exam-acknowledgement.ts`:
  - **A definite refusal** (4xx or a config error): the S3 object is deleted.
  - **A gateway status or timeout** (502, 503, 504, network): the object is kept and the file is
    reported `uncertain`, since the row may still commit.
  - **Anything else:** it looks for the row by S3 key, and deletes the object only if there is no row.
  - `uncertain` makes the exit code 1. Before re-running, open the student's Documents tab.
- **The dry run** (the default) prints each matched student's school and current batch. Read that
  list before `--apply`: it is the check that a wrong ID in the manifest would not put one child's
  photo on another child.

## Building the manifest
The manifest is a CSV that is never committed: it lists students. It has one row per file:

| column | value |
|---|---|
| `student_id` | the programme ID (`student.student_id`, as on the Documents tab), not `student.id` |
| `source_file_id` (or `drive_file_id`) | the Drive file id. The file must sit in `--photos-dir` under exactly this name. |
| `variant` | `colour`, `bnw` or `cutout` |
| `mime_type` | `image/jpeg` or `image/png` |
| `md5` | Drive's `md5Checksum` for the file |

How the 2026 one was built:

1. **List the shoot folder recursively** through the Drive API (`files.list` with
   `supportsAllDrives`). Keep `id`, `name`, the folder path, `mimeType` and `md5Checksum`.
2. **Assign a variant.** The path or name contains `no_bg`, or the file sits in a PNG folder →
   `cutout`. The folder name contains `bnw` → `bnw`. Anything else → `colour`.
3. **Match each file to a programme ID.**
   - Comms name the files or folders by student. Take the names from the shoot folder, never by
     reading a face or a name printed on a frame.
   - Map each name to a programme ID against the school's roster.
   - Review the matches by hand. Leave an unclear match out: it goes back to Comms to name.
4. **Download each file's original bytes** with `files.get_media`, as `<photos-dir>/<file id>`. Check
   each download against `md5Checksum`.

Keep the manifest and photos out of the repo, in a local cache or a private bucket.

## Steps
1. Put the prod credentials in `.env.production` (`missingEnv` lists what is needed). Never commit it.
2. Run the dry run and read it:

   ```
   npm run photos:import -- --manifest=/path/manifest.csv --photos-dir=/path/photos --env=production
   ```

   Every `bad_image`, `md5_mismatch`, `unknown_student` or `too_large` line needs a decision. Then
   check the school and batch list.
3. Do a trial run, then look at those three students' Documents tabs:

   ```
   ... --env=production --uploaded-by=<you>@avantifellows.org --apply --limit=3
   ```

4. Do the full run, keeping the per-file outcome:

   ```
   ... --apply --uploaded-by=<you>@avantifellows.org --results=/path/out.csv
   ```

5. Check the result: call `get_student_photos` from Claude for two or three students.

Re-runs: once Comms name more photos, add their rows to the manifest and run steps 2–4 again. Files
that are already loaded are skipped.

## Gotchas
- **Use `--env=production`, not `--env-file=`.** Through `npm run`, Node can take `--env-file` for
  itself.
- **Variants share a student, not a document.** Each file is its own document. `variant` is the only
  thing that groups them.
- **Never paste the tool's links into a doc or message.** They expire in 10 minutes and show a
  child's face. The tool's instructions already tell Claude this.
