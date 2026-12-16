---
name: student-addition
description: Context for the Lakshya/JNV self-service student addition feature: one-by-one lateral entry, bulk upload, DB Service writes, validation, and permissions.
triggers:
  - "student addition"
  - "bulk upload"
  - "lateral entry"
  - "create-with-enrollments"
  - "G10 board"
edges:
  - target: context/architecture.md
    condition: when seeing how the school page, LMS API route, and DB Service connect
  - target: context/data-access.md
    condition: before writing create/update/dropout/document mutations
  - target: context/permissions.md
    condition: before gating create/bulk/edit/delete routes
  - target: patterns/add-api-route.md
    condition: when adding LMS API routes for create or bulk upload
  - target: patterns/db-service-write.md
    condition: when proxying student writes to the DB Service
last_updated: 2026-12-16
---

# Student Addition

The September 7 main-branch merge preserves Phone Registration checks in the shared school/centre roster projection. Both queries bind NVS as `$3`; the school query binds program attribution order separately as `$4`. This avoids treating the program-order array as an NVS program ID.

School and centre roster reads materialize the `student_program_dropout` audit subset once per query before evaluating each Student's `dropout_program_ids`. The lateral aggregate still uses distinct non-null Program IDs, excludes Programs in the current batch-membership array, and retains the existing JSON cast and SQL null behavior. The independent NVS undo-eligibility predicate continues reading the full audit table, including explicit undo records. School and centre membership, Grade fallback, attribution, projections, ordering, and parameter arrays are unchanged.

Source context: GitHub issue https://github.com/avantifellows/af_lms/issues/197 is the current revised implementation PRD. Issue #155 describes the prior implementation and issue #144 remains reference context only.

## Current Behavior: Phone Registration Mode (Production Deployed 2026-09-07)

GitHub issue https://github.com/avantifellows/af_lms/issues/296 is the build-ready decision issue. AF LMS slices #297–#303 have implemented the foundation plus the Add Student and Bulk Upload paths, mode-aware template download, scoped existing-Student phone correction, the Approved-mode phone-cohort backfill contract, and activation/regression coverage: a typed code registry with Phone and Approved modes, mode-resolved canonical fields, shared mode-aware validation, an explicit mode/version handshake on NVS DB Service writes, mode-aware Add/Bulk UI and API behavior, the exact HQ Phone workbook, strict Phone bulk schema detection, example-row removal before limits and writes, x14-safe workbook compaction, directly retryable 11-column Phone rejected CSVs, duplicate/conflict result presentation, server-side three-fact phone-cohort inference with current PEN/G10 state, strict NVS correction/backfill authorization, atomic correction/backfill payload and error handling, fill-once identifier locks, and Edit guidance. AF LMS and DB Service now both select Phone mode; their coordinated production deployment completed on September 7. The Approved Add/Bulk/Edit behavior and workbooks remain covered by explicit Approved-mode regression injection for the future post-approval flip. The existing JNV NVS Add Student and Bulk Upload flow uses Phone Registration Mode:

- Phone mode never takes PEN or Grade 10 Roll Number. Since #645 Add Student and Edit Student collect Annual Family Income in Phone mode, and Add Student asks for every Required Detail; Bulk Upload still refuses the income and keeps its 11 columns. The two field sets are no longer the same: see "Add Student asks for all 13 Required Details" below. G10 board remains required in both.
- The exact HQ workbook `NVS_Lakshya_Data_Template_updated_19th_August_2026.xlsx` is the approved static asset (SHA-256 `657f236c35bda1d01375126394091a68ff7a4e3753c8036a030835762739c6e7`). Its dropdowns use Excel `x14:dataValidations`; copy and serve the bytes without regenerating the workbook through ExcelJS/openpyxl.
- The workbook offers Grade 11 for the primary drive, but AF LMS and DB Service continue accepting both Grade 11 and Grade 12.
- Parent phone is required, exactly 10 digits, begins with 6 through 9, and is stored as both `user.phone` and `student.student_id`. Portal keeps Student ID plus Date of Birth and already scopes verification by the selected auth group.
- Identity and existing matching use `(student_id, auth_group)` with `EnableStudents`. In-file duplicate phones reject every affected row; another-School matches do not transfer.
- Bulk-upload column headers in both Phone and Approved modes are matched after trimming outer whitespace and ignoring case. Choice cell values for Gender, Category, G10 board, Board Stream, and (in Approved mode only) Annual Family Income match exact configured labels after outer trimming and case-insensitive comparison, then are canonicalized to those labels. CWSN and Primary Exam preparing for were already case-insensitive. Fuzzy matches, synonyms, and punctuation changes are not accepted; other cell validation remains unchanged. Missing, unknown Phone-mode, and duplicate canonical columns still fail schema validation.
- Bulk-upload unsupported dropdown errors name the submitted value and configured choices for Gender, Category, CWSN, G10 board, Board Stream, Primary Exam preparing for, and enabled Annual Family Income. Required blanks get `[Field] is required`; Father Name and Approved-mode income remain optional. This message change is bulk-only; Add/Edit behavior and all accepted choices, aliases, case/outer-space normalization, and Phone-mode restricted fields are unchanged.
- Locally rejected rows carry optional `unsupported_choice_fields` metadata through Check and final results. The preview validates that metadata against the row's field errors and shows the fresh-template guidance once immediately above the error table only when an unsupported choice exists. Missing fields, duplicate phones, and other errors do not trigger it. Correction CSVs retain the complete field messages and original submitted values; the guidance is not repeated per row or exported. Result columns have bounded widths with wrapping, including unbroken submitted text, and contained horizontal scrolling on mobile.
- Bulk schema mismatches return structured `templateMismatch` / `template_mismatch` missing, unexpected, and duplicate header details through the LMS API; the upload modal shows only populated groups and links the current mode template. Approved mode still tolerates genuinely extra columns, and the structured `legacy_apaar` marker/message is reserved for files that actually include an APAAR ID header.
- The active mode is a code constant changed by coordinated AF LMS and DB Service PRs/deployments. No database mode configuration or School selector is added.
- Every Add/Bulk write carries `registration_mode` and `registration_mode_version`; the expected DB Service mismatch response is `{ error: { code: "registration_mode_mismatch", message: string } }`, which AF LMS surfaces as a fail-closed temporary-unavailability response without row results.
- Existing phone-mode Students keep their phone Student ID after approval. Scoped Admins, Program Managers, Program Admins, PMU Managers, and PMU Govt School Users can atomically correct phone plus Student ID with audit, and later fill a blank PEN or G10 Roll Number once. Annual Family Income remains optional.
- Mode provenance is inferred from current JNV NVS membership, current `EnableStudents` membership, and equality of Student ID and normalized phone; no mode column is added. The existing-Student Edit route uses that same server-side inference: Phone-mode phone changes require the scoped NVS actor gate, send the mode/version correction contract to DB Service, and map same-school/other-school duplicate responses plus coordinated-mode failures without writing in LMS. The roster forwards the inferred flag to EditStudentModal, which explains that changing the phone changes Student ID and immediate Portal login; restricted PEN and Grade 10 Roll Number submissions are refused at the LMS boundary while Phone mode is active. Annual Family Income is accepted there under JNV NVS since #645 and refused under any other program.
- DB Service lookup checks provide duplicate safety, while the small concurrent-create race without a cross-table database constraint is accepted. `avantifellows/db-service#648` is not a blocker.
- Non-LMS phone correction for this cohort is unsupported until the generic import lookup is fixed in `avantifellows/db-service#703`; that follow-up is separate and assigned to Aman.

The planning branch is `grill/nvs-phone-registration-mode`; ADR 0006 records the permanent phone-identity trade-off. AF LMS now has Phone Registration Mode active in code. The coordinated production deployment and no-write mode-mismatch probe completed on September 7. The separate EnableStudents manual Portal login smoke gate in `docs/nvs-phone-registration-release.md` remains to be recorded; the non-EnableStudents regression below does not substitute for it. The accepted concurrent-create race without a cross-table database constraint remains documented, not fixed.

## Uniform Sizes on Edit Student

GitHub issue https://github.com/avantifellows/af_lms/issues/395 asked for optional
`tshirt_size` and `track_pant_size` so vendor orders can be placed from roster data. PR #401
first put them on the Add Student form; PR #407 moved them to **Edit Student**, because
physical centres never open Add Student — all their Student information is captured and
edited through the Enrollment tab, so collecting the sizes at enrolment reached only the
online-centre cohort.

Both are dropdowns over the vendor chart XS–XXXL, labelled with their chest or waist
measurement; only the bare size code is stored. The codes, the offered subset and the labels
live in `src/lib/uniform-sizes.ts` — a dependency-free client-safe module, so the dropdown
and the server validation cannot drift. `UNIFORM_SIZES` is the full set the DB Service
`student_tshirt_size_check` / `student_track_pant_size_check` constraints accept;
`OFFERED_UNIFORM_SIZES` is the narrower list the form offers, which is why XXS is storable,
and editable on a row that already has it, but never offered.

Both fields are optional and clearable. They ride the ordinary `PATCH /api/student/[id]`
path: `STUDENT_EDITABLE_FIELDS` names them, `canonicalizeStudentEditPayload` canonicalizes
the case and accepts `""`, and the DB Service `trim_to_nil` turns that blank into NULL. The
Edit modal sends only changed fields, so an untouched size is never in the payload.
`STUDENT_COLUMNS` in `src/lib/school-students.ts` selects both, which covers the school and
centre rosters at once.

Not collected at enrolment, and deliberately so: neither Add Student nor the bulk templates
ask for a size, so `getStudentAdditionUploadColumns`, both static workbooks and the
rejected-row CSV contract stay unchanged. The DB Service ingestion allowlist from #763 is
left in place but is now unused by the LMS; removing it is a separate decision.

Hidden for PMU (JNV NVS) Students: uniforms are ordered only for physical-centre programs, so
`EditStudentModal` renders the Uniform Size section only when its `programId` (the roster's
selected program) is not `PMU_PROGRAM_ID`. UI-only gate; the PATCH path still accepts the
fields, and the modal never sends them for NVS because they are never rendered.

Student documents follow the same rule (PR #433): under the NVS program the Edit Student
Documents tab is not rendered and the roster card's expanded Documents list is hidden via
`StudentCard`'s `isNvs`. The `/api/students/[id]/documents` routes are unchanged. Exam
registrations (#434) are physical-centre only for the same reason, so NVS has **no tab strip
at all** — Details is the whole form, and the card carries neither the exam tags nor the
Exam Registrations table. The NVS roster card's expanded view is limited to the Edit Student
fields its summary doesn't already show (`NvsDetailGroups` in `StudentTable.tsx`: CWSN,
Father Name, Annual Family Income, Board Stream, G10 board, Grade 10 Roll no), plus Grade 10 %
in Maths and Science (#653, editable since #659). Keep the two
in sync when an Edit Student field is added or removed for NVS.

Uniform sizes (#395), the Edit Student field parity work (#431) and exam registrations
(#434) were each raised by the physical-centre team and each shipped to NVS first, then had
to be gated afterwards — which is why `AGENTS.md` now asks for the audience before anything
is built. "The issue doesn't say" means ask, not "every program".

## Edit Student and the card show the same fields, for centres (#431)

GitHub issue https://github.com/avantifellows/af_lms/issues/431 found the roster card
showing 21 profile fields Edit Student could not change, and 4 editable fields the card
never showed. Teachers do most of these edits, so they could see data they had no way to
correct and save data they could not see afterwards.

**Physical centres only.** JNV NVS PMU did not ask for the contact and household details
(checked with Dhyanesh on PR #437) and #431 was raised for the centres. (HQ has since approved
Annual Family Income alone for the Phone-mode cohort, #645.) So under `PMU_PROGRAM_ID` the Edit form hides the new sections, the card
keeps the `NvsDetailGroups` shape #433 gave it, and both services refuse the fields:
`canonicalizeStudentEditPayload` takes the authorized `programId` from the route and answers
a field error for `CENTRE_ONLY_EDIT_FIELDS`, and the DB Service answers 422
`unsupported_for_nvs` for the same set. Father Name and Annual Family Income are *not* new,
so they stay on the NVS form, where they sit in Student Details rather than the new sections.

For centres, Edit Student gained Contact & Address, Father, Mother, Guardian and
Socio-economic sections mirroring the card's groups, and the card gained CWSN, G10 board and
the uniform sizes. CWSN is spelled "Children with Special Needs (CWSN)" in both places for
every program, as is the Locked Identity hint.

School Medium is the one field dropped rather than made editable — the program team does
not want it edited (Venu, on the issue) — so it left the card too. `STUDENT_COLUMNS` still
selects it, so showing it again is a one-line change. G10 board renders as CBSE / Others on
the card (`formatG10Board`), the way Edit Student offers it, rather than the raw board name.
Both read the stored value through `g10BoardChoice` in `student-addition-fields.ts`: only an
exact "CBSE" is CBSE, anything else Others. The one difference is a null board: Edit shows
Others (the DB Service stores Others as null), but the card shows "—", because null is also
a board nobody ever entered and "Others" would claim one for those Students.

Validation lives in `canonicalizeStudentEditPayload`: contact phones (WhatsApp, father,
mother, guardian) are ten digits with no leading zero, pincode is six with no leading zero
(no Indian pincode starts with one), email must be able to reach a mailbox, and the three
education levels plus Monthly Family Income are dropdowns (`EDUCATION_LEVEL_OPTIONS`,
`MONTHLY_FAMILY_INCOME_OPTIONS`). Blank clears, as the uniform sizes already did. A stored
value the list no longer offers (e.g. an education level of "10th") still renders, because
`selectField` prepends the current value. The modal filters as you type — digits for the
phones and pincode (all of them, so an overlong number fails rather than being truncated),
and for the three parent names letters in any script, combining marks, spaces and `. ' -`
(`parentNameCharactersOnly`). A narrower A–Z filter stripped stored Hindi names to nothing
and dropped the dots from names like "K. Geetha" on any edit. The edit canonicaliser accepts
the same set for Father Name (`isValidParentName`) and keeps it as typed bar the spacing:
unlike Add Student, an edit no longer strips its dots or re-cases it. Add Student's Father
Name filter is still `lettersAndSpacesOnly`.

Because the form is now long, a failed save scrolls the first field error (or the banner,
which carries `role="alert"`) into view and focuses it. Without that, Save looked like it
did nothing: the error sat about 1650px above the viewport on a laptop. Every input follows
the `edit-student-<field>` id the lookup uses; an error for a field the form doesn't render
falls back to the banner. It happens once per Save (`focusErrorAfterSubmitRef`), not on
every error-state change, because each keystroke clears the banner and would otherwise pull
focus back to the failed field.

**DB Service dependency:** `PATCH /lms/students/:id/update-with-enrollments` answers 422
for any field outside its contract, so the db-service branch
`feat/lms-student-contact-family-fields` (seven `user` fields, thirteen `student` fields,
blank-to-NULL, the NVS refusal, and guards for length, phone, pincode and email) must be
deployed before this ships. Its rules and these are deliberately identical — change them
together, or the form will accept what the Service refuses.

## Exam Registrations (Exams tab)

GitHub issue https://github.com/avantifellows/af_lms/issues/434 asked for the competitive
exams a Student applies for to be captured in the LMS instead of an ops sheet. Edit Student
has an **Exams** tab after Documents, one block per exam. It is a **physical-centre
feature**: the issue drew no program distinction, and the Programs team confirmed on
2026-10-23 that it is for physical schools only, as #395 and #431 were. PMU (JNV NVS)
Students are gated out in four places — the Edit Student tab strip (`isPmuProgram`), the
roster card (`StudentCard`'s `isNvs`), the roster read (`collectsExamRecords` in
`school-students.ts`, which keeps a mixed-program Student in), and the API, where both verbs
refuse a Student whose every current batch is NVS (`isPmuOnlyStudent` in `permissions.ts`,
403). The API gate is the one that matters: hiding the tab alone would leave the endpoint
open.

The exams on offer are a curated list of `exam.name` values in `src/lib/competitive-exams.ts`
— client-safe, so the picker and the server validation cannot drift. The `exam` table also
holds internal rows (Baseline, Selection, Hiring Test, TET, Board Exam, Miscellaneous) and a
generic "State CET" row that are never offered (the state CETs worth recording are named
individually), and the API refuses an exam outside the list, so the endpoint can't be
used to attach one to a Student. BITSAT has no `exam` row and so is not offered. The same
module holds the Board Stream rules (PCM → JEE Mains, PCB → NEET, PCMB → both), which only
decide which blocks *open* — nothing is stored until a teacher fills one in, and any block
can be removed.

Per exam: **exam year** (`LATEST_EXAM_YEAR = 2027` in `src/lib/competitive-exams.ts`, shared with `JEE_FORM_EXAM.examYear`; selectable range `examYearRange()` capped at `min(LATEST_EXAM_YEAR + 1, UTC year + 1)` to match db-service; required and auto-filled on new rows and when editing legacy NULL-year rows. On save, untouched rows — including NULL or prior-year rows — are skipped; an edited row that keeps its stored year is checked against db-service's bounds (`1990` to UTC year + 1) rather than the LMS selectable range; new rows and rows whose year changed are checked against `examYearRange()`), application number (required — see the DB Service note below), application password and, for an exam that runs more than once a year, the sittings applied for. Only JEE Mains has sittings today (`EXAM_SESSIONS`). One row per exam is kept until multi-year registrations (`af_lms#568`) are built.

**Passwords are KMS-encrypted (2026-11-16, confirmed with Programs).** The LMS encrypts an
exam-portal password with AWS KMS (`src/lib/exam-password-crypto.ts`, key
`EXAM_PASSWORD_KMS_KEY_ID`, its own IAM user) before it goes to the DB Service, which stores
the base64 ciphertext in `student_exam_record.application_password_ciphertext` without any
key that could read it; BigQuery gets the ciphertext only. The encryption context carries
the Student id, so a ciphertext copied to another Student's row won't decrypt.
`EXAM_PASSWORD_KMS_ENDPOINT` points the client at the e2e fake KMS; with `NODE_ENV=production`
it is honoured only for a loopback host (`localhost`, `127.0.0.1`, `::1`, parsed with `new URL`;
anything else or a malformed value is ignored for the AWS endpoint, with one `console.warn` that
never names the value), so a stray setting can't send passwords and signed requests elsewhere
(2026-11-24). No read in
the LMS selects a password: the tab and the card both get `has_password` (ciphertext, or a
non-blank legacy plaintext the backfill has not reached). A stored password shows masked
with **Show** (roles with `exam_passwords` view), **Change** and **Remove**. Show calls
`POST /api/students/[id]/exam-records/[recordId]/password` — same gate as the tab, then
`exam_passwords` view, then the record must be this Student's (404 otherwise) — which
decrypts, appends a row to `lms_exam_password_reveals` (viewer email + role, Student,
registration, exam; append-only, schema in db-service), and only then returns the password
with `no-store`. A reveal that can't be logged isn't made. Teachers reach their schools'
Students and PMs their assigned schools' through `canAccessStudent`; Programs required
both to see passwords and allowed admins and program admins to.

The save is tri-state per registration: `application_password` left out keeps what is
stored (the tab never has it to send back), `null`/blank clears it, a string replaces it.
A KMS failure fails that registration like a DB Service failure, and the plaintext never
leaves for the DB Service; the warning says only that the password could not be encrypted
(KMS errors name the key and IAM user, so they stay in the server log). Writes send
`application_password: null` alongside the ciphertext, which wipes any legacy plaintext on
the row, and a password write fails unless the DB Service answers with exactly the
ciphertext sent and no plaintext — a DB Service without the ciphertext column would
otherwise drop it and report success. Reveal state in the tab is keyed by record id, and a
reveal still in flight when the tab reloads or saves is discarded when it lands. `scripts/encrypt-exam-passwords.ts`
re-encrypts the rest (dry-run by default, round-trips every value before writing); once
it reports nothing pending, a db-service migration drops `application_password`.

Reads go through Postgres (`src/lib/student-exam-records.ts`), writes through
`PUT /api/students/[id]/exam-records`, which both verbs gate with `gateExamRecords`
(`src/lib/exam-records-gate.ts`): `canAccessStudent(..., { requireEdit: true })`, then
`isPmuOnlyStudent`, which 403s a JNV NVS Student. The route reconciles against what is stored: removals first (an
application number moved between exams would otherwise collide with the DB Service's
upsert), then a PATCH per changed registration and a POST per new one, skipping no-ops.
Per-call failures come back as `warnings`; everything failing is a 502.

The roster never carries a password — `listExamSummariesForStudents` selects the same
`has_password` expression, and the card renders a fixed mask. That
read is wrapped in a try/catch: the roster is the point of the page, so a database without
the DB Service migration loses the exam tags rather than the roster.

Deferred, per the issue: exam results (date, score, percentile, ranks), bulk upload of exam
details, and the ops sheet's email / contact number / roll number — db-service PR #776 adds
those columns but the tab does not collect them yet.

### Exam acknowledgements

The confirmation page an exam portal issues once the form is submitted is uploaded on the
Exams tab, under each saved registration: one slot per stored sitting (JEE Mains Session 1,
Session 2), otherwise one slot. An unsaved exam, or JEE Mains with no sitting saved, shows
a hint instead. Physical centres only, like the tab.

- One file per slot (a single photo or PDF; the route 400s on more; empty-MIME files whose bytes start with `%PDF-` are accepted and stored as `application/pdf`). Stored as an `lms_student_documents` row of type `exam_acknowledgement` (`EXAM_ACK_DOCUMENT_TYPE` in `src/lib/exam-acknowledgements.ts`) linked by `student_exam_record_id` + `exam_session` (db-service#889 migrations `20261125120000` + `20261130193832`). Deliberately **not** in `DOCUMENT_TYPES`: both `exam_acknowledgement` and legacy `jee_main_confirmation` (`isExamDocumentType`) are hidden from Documents `GET`, refused on Documents `DELETE` (400), and refused for NVS-only Students (`isPmuOnlyStudent`, 403) on `GET /api/students/[id]/documents/[docId]/page/[n]`.
- Upload/remove: `POST/DELETE /api/students/[id]/exam-records/[recordId]/acknowledgement` behind `gateExamRecords`; the record must be the Student's, the DELETE's `document_id` this record's current acknowledgement. Upload goes through the shared server-only `storeExamAcknowledgement` (`src/lib/store-exam-acknowledgement.ts`), which sends `history_source` and `history_actor_email` (as do exam-record writes in `src/lib/db-service-exam-records.ts` and deletes via query params). Page bytes go through the existing documents page route (`canAccessStudent`, view only, plus NVS refusal for exam document types). The list sits in Edit Student, so view-only users have no listing yet.
- Slots follow the **stored** `sessions_applied` (`acknowledgementSlots`), the same rule the DB Service applies, not the exam name — so the two can't disagree.
- The DB Service owns the cross-row rules, each in one transaction with the record row locked: one current acknowledgement per record and sitting (partial unique index; an upload replaces the old one), and unticking a sitting, moving the record to another exam, changing a set `exam_year` (NULL → a year keeps them), making a real `application_number` change (trimmed, case-insensitive), or deleting the record soft-deletes the acknowledgements that no longer fit and appends to `student_exam_record_history`. The tab warns ("Saving will also remove: …") using the same rule (`willRetireAllAcknowledgements`).
- Reads (`attachAcknowledgements`, `tryListExamRecordHistory`) fail soft: before the db-service#889 migrations the tab loads its registrations with `acknowledgements_available: false` / `history_available: false` and hides uploads / the History section.
- Lost-response safety (`storeExamAcknowledgement`): S3 bytes are deleted immediately on a `DbServiceConfigError` (thrown before any request is sent) or a definite 4xx DB Service refusal. On 502/503/504 or a network/timeout error, S3 bytes are kept and logged (db-service may still commit after a row-lock wait). On an unparseable 2xx body or another 5xx (e.g. 500), Postgres is checked by S3 key first and S3 is cleaned up only if no row exists. If the response lacks the expected exam link, the route logs and answers 502 without soft-deleting or deleting S3 (db-service#889's CHECK prevents live unlinked acknowledgements, and soft-deleting after a replace would empty the slot).
- History: the Exams tab shows a collapsed **History** section (`ExamRecordHistorySection`) piggy-backed on `GET`/`PUT /api/students/[id]/exam-records`, reading `student_exam_record_history` directly via `src/lib/exam-record-history.ts` (newest first, fetching `LIMIT + 1` to cap at 50 and set `history_truncated` accurately, filtering `changes` to the shared allowlist server-side via `sanitizeExamHistoryChanges`, including deleted registrations) and formatting via shared client-safe `src/lib/exam-record-history-format.ts` (IST time, actor email or "Unknown", screen label, known fields only, password redacted as "Password changed", and a cap notice only when `history_truncated` is true).
- The upload page reading/validation is shared with the Documents upload in `src/lib/document-upload.ts`.

## Required Details on the NVS Student card (#645, slice #653)

JNV NVS only; physical-centre cards are unchanged. `src/lib/required-details.ts` (client-safe) is
the one rule for the 13 Required Details: `requiredDetailsApply` (active, Grade 11 or 12) and
`missingRequiredDetails` (ordered `{ key, label }`, empty when the rule does not apply). Anything
that shows a missing detail must call it, never decide "missing" itself. It is separate from the
physical-centre `INFO_ITEMS`. CWSN No is an answer; blank CWSN is missing even under a `PWD-`
Category; G10 board blank or "Others" is missing; a Grade 10 % must be a whole number from 0 to 100.

On the card the rule drives a red "n details missing" badge, red "Missing" in place of "—" in the
required fields, and a "Missing: a, b" line; a view-only account sees them too. The name heading
keeps "—" when blank (only the line and the badge name it). Other grades and the Dropout tab keep
"—" everywhere. The NVS card shows the stored G10 board short form (`storedG10Board`), not
CBSE / Others. The shared roster columns (`STUDENT_COLUMNS`) now read
`percentage_in_grade_10_math` and `percentage_in_grade_10_science`, both stored as text;
`e2e/tests/nvs-enrollment.spec.ts` proves that read against the fixture database.

**The two marks leave the server only for Students shown under JNV NVS (#668).** A roster goes to the
browser whole, so hiding a column in a component is not enough. `withoutGrade10Percentages`
(`required-details.ts`) drops both keys in two places:

- the read (`school-students.ts`): `getSchoolRoster` keeps them for `studentInProgram(s, 64)`, the set the
  NVS card and Download List use; `getCentreStudents` goes by the centre's own Program, so a Student who is
  also in JNV NVS carries none on a physical-centre page;
- `RosterPage`: a viewer with no JNV NVS card gets none, as their browser still receives a mixed School's
  NVS Students.

To check a page's payload, use a production build (`next start`): `next dev` adds the raw query rows to the
page as debug data, so the marks look as if they leaked.

## Edit Student under JNV NVS is its own form (#645, slice #656)

`EditStudentModal` is now only the shell (title, close): program 64 gets `NvsEditStudentForm`, every
other program `CentreEditStudentForm` (same file as the shell) with its Documents and Exams tabs. Both
are built from `src/components/edit-student/`: `EditStudentFields.tsx` (fields and shared sections) and
`use-edit-student-form.ts` (values, checks and the request; its hook is the centre form's Save Changes).
NVS saving is `use-nvs-edit-student-form.ts`, next section. Change what NVS shows in the NVS form, not with
a program branch in the shared pieces.

- Order: Student Name, Date of Birth, Gender, CWSN, Category, Parents Phone Number, Father Name, Annual
  Family Income; then Grade, Primary Exam preparing for, Board Stream, G10 board on its own row,
  Grade 10 % in Maths, Grade 10 % in Science.
- The banner and the red "Missing" tags and borders come from `missingRequiredDetails` on the **saved**
  Student, not on what is being typed, so they always match the card. None for another grade.
- The tag sits beside the `<label>` and describes the input (`aria-describedby`), so a field's
  accessible name never changes.
- Annual Family Income is shown for every NVS Student. The edit route accepts it for a phone-registered
  Student only under program 64; other programs still refuse it, and PEN and Grade 10 Roll no stay
  refused for them everywhere.
- Below the `sm` breakpoint its fields are 44px tall; the centre form's are unchanged.

### Each detail saves on its own (#645, slice #657)

| Detail | Saves |
|---|---|
| Gender, Board Stream, Annual Family Income, G10 board | when picked |
| CWSN and Category | when either is picked, both in one request (next section) |
| Student Name, Date of Birth, Father Name, Grade 10 % in Maths, Grade 10 % in Science | when the field is left, if changed and valid |
| Parents Phone Number, Grade, Primary Exam preparing for, and PEN / Grade 10 Roll no backfill | only with Save Changes |

Why those wait: the phone is the Student's login, and DB Service replaces the Batch at once on a Grade or
stream change. Primary Exam preparing for saved when picked until #671 (product owner, 16 Dec 2026).

- `useSaveQueue` sends one request at a time, in order, and knows nothing about fields. To make another
  detail save on its own, add it to `SAVED_WHEN_PICKED` or `SAVED_WHEN_LEFT`; `savedTogether`
  says which details travel with it. `FIELDS_WITH_ERRORS` lists the fields that can show an error.
- The form keeps its own copy of the last saved Student (`StudentTable` holds the row it was opened from,
  which a refresh does not update). The banner, tags and "has this changed?" all read that copy.
- A wrong value, or a refusal that names a field, shows under that field and blocks Save Changes until the
  field is edited. A failure that names none (network, 500) is told in the footer only, so Save Changes
  can send it again. A request that got no answer reads "Not saved. Check your connection and try again."
  (`unanswered` on the `patchStudent` result); the physical-centre form still shows the browser's words.
- Save Changes first waits for saves under way, sends whatever is still unsaved, and closes. With nothing
  unsaved it just closes.
- Close, the ✕, Escape and a click outside are one path, `requestClose` (#667; the shell calls it through
  the form's ref). It leaves the field being typed in, waits for the saves under way, then closes. If that
  brings up a refusal, or a wrong value's error, that was not on screen when the press began, it stays open
  and shows it; pressed again, it closes. So a School with no connection is told once, not kept in the
  form. A Parents Phone Number, Grade or Primary Exam preparing for change waiting for Save Changes is
  dropped.
- While Save Changes or a close is waiting, a disabled `<fieldset>` locks every field, so nothing can be
  typed that misses the save. Unlock before moving focus (`flushSync`): a disabled field takes none.
- The footer says "All changes saved" only when no field differs from the saved Student. Over a waiting
  change it says "Press Save Changes to save your other changes."; over a typed value whose field has not
  been left, the opening "Changes save automatically as you fill them in."
- Enter in a text field is Save Changes. Enter on a dropdown does nothing (#667): browsers would submit the
  form, which closes it. jsdom does not, so `e2e/tests/nvs-enrollment.spec.ts` covers it.
- Closing leaves the page where it was (`keepScrollOnClose` on `ui/Modal`, NVS only), so the updated Data
  completeness numbers stay in view.
- Approved mode only: income waits for Save Changes until the Student has a PEN or Grade 10 Roll no,
  because the route refuses it without one.
- `blankedRequiredDetails` (`src/lib/required-details.ts`) is the one "cannot be emptied" rule, read by the
  form and, under program 64, by the edit route (422 "<detail> is required"). Father Name can be cleared.

### CWSN before Category, saved as a pair (#645, slice #658)

- CWSN is a Yes / No select showing the **stored** answer only: the NVS form's value is `null` when it is
  blank, also under a `PWD-` Category. The centre form still reads `PWD-` as ticked. Category shows without
  its prefix and is disabled ("Answer CWSN first.") until CWSN has an answer.
- A change to either sends both, the Category **without** the prefix; `canonicalizeStudentEditPayload` adds
  it. `storedCategory` (`student-addition-fields.ts`) is the one prefix rule (`Gen-EWS` + Yes = `PWD-EWS`),
  also read by Add Student, Bulk Upload and the "Saved as PWD-… because CWSN is Yes." hint.
- DB Service refuses CWSN without a valid Category, so while Category is blank or not one of the five
  options the CWSN answer is held in the form: a hint under Category and the footer say it is not saved.
  Save Changes then saves everything else and stays open, with that hint as an error.
- A refused save of the pair is not reported once a later save carries the same details: that one answers.

### Grade 10 % in Maths and Science (#645, slice #659)

- `grade10Percentage` (`src/lib/required-details.ts`) is the one "whole number from 0 to 100" check: it
  returns the stored form (no leading zeros) or `null`. The Required Details rule, the form and the edit
  route all call it, with `GRADE_10_PERCENTAGE_ERROR` as the wording. Do not write a second copy.
- The fields take digits only and drop leading zeros as they are typed; every other digit is kept, so 101
  is refused, not cut to 10. A stored value that fails the check ("85.5") shows empty and Missing.
- `PATCH /api/student/[id]` takes both keys under program 64 only, as text or a number. Any other program
  gets a 400 for the whole edit, so the value is never silently dropped. The physical-centre form has
  neither field.

### G10 board is picked from the board list (#645, slice #660)

- `src/lib/g10-boards.ts` (client-safe) holds the search, the three headings and "Full name (SHORT)"
  (`g10BoardLabel`); `getG10Boards` (`src/lib/g10-boards-read.ts`, server-only) is the one read of
  `g10_boards`, deactivated boards included. `RosterPage` reads it only when the JNV NVS card is shown and
  passes it down; the edit route reads it itself, only when an NVS edit carries a board.
- `G10BoardCombobox` (`src/components/enrollment/`) treats typed text as a search and nothing else: the ✕,
  Escape and leaving the field drop it, and the chosen board stays until another is picked. There is no
  Others and no way to pick none. A deactivated stored board is shown but not offered.
- Under program 64 the route accepts only an active code (422 "G10 board is not on the board list").
  Every other program keeps CBSE / Others, with `g10BoardChoice` reading the stored value.
- DB Service can refuse a board because of the stored Grade 10 Roll no. The form then goes back to the
  board stored at that moment with the reason under the field, as that roll number may rule out every other
  board. While a later board pick is still queued, a refusal changes nothing: the later pick answers (#668). The
  reason goes when the next search is typed. It is linked to the field for screen readers
  (`aria-invalid`, `aria-describedby`); the other Edit Student fields' errors are not yet.
- Approved mode: a Grade 10 Roll no sent without a board follows the stored board's rule (CBSE digits, any
  other board letters and digits), whatever that board is, deactivated ones included.

## Add Student asks for all 13 Required Details (#645, slice #661)

| | Add Student (JSON) | Bulk Upload (multipart) |
|---|---|---|
| G10 board | an active code from `g10_boards`, no Others | CBSE / Others |
| Grade 10 % in Maths and Science | required | not a column |
| Annual Family Income | required in both Registration Modes | Approved mode only, optional |
| PEN, Grade 10 Roll no | Approved mode only, one of the two | the same |

- `validateStudentAdditionInput` serves both. Add Student's form and route pass
  `addStudent: { activeG10BoardCodes }`; without it the rules are Bulk Upload's. Never infer the path from
  the input, and never pass it from `student-addition-bulk.ts`.
- `getStudentAdditionUploadColumns` is the Bulk Upload contract only (template, parser, rejected-row CSV).
  The form's own fields and labels are `FIELD_LABELS` in `AddStudentModal.tsx`; what Phone mode leaves out
  is in `fieldsForRegistrationMode` beside it.
- The route reads `g10_boards` itself, for a single Student only. The form gets the list from the page.
- The button stays disabled until everything is valid, and the footer says why: "Fill in or correct: CWSN,
  Category", the first three fields at fault and how many more. Each field also shows its own error once touched.
- CWSN comes before Category, which is locked ("Answer CWSN first.") until CWSN is answered. Nothing is
  saved on its own here: the form submits once.
- In Phone mode "Parent phone number will be the Student ID…" is the help text of Parents Phone Number, in
  Family Details (#671). The Approved-mode Student ID messages stay in Grade 10 Info, beside the roll number.
- DB Service must accept both Grade 10 % keys and the income in Phone mode (db-service#921), or it rejects
  every added Student. The Registration Mode handshake and its version did not change.

## NVS Data completeness section (#645, slice #654)

With the JNV NVS card selected, `EnrollmentTabContent` renders `NvsDataCompleteness` where a physical
centre gets the #468 table; both sit in the same card, row and chip (`CompletenessSection`,
`CompletenessRow`, `CompletenessChip` in `DataCompletenessTable.tsx`). It replaced the Admission row
(% Info, % Docs), whose rule module and per-Student `consent-status` route were deleted with it: NVS
now makes no completeness request at all.

- `buildNvsDataCompleteness` takes the Students in view and counts only those the rule covers, so a
  Grade 10 Student or a dropout is in no number. `infoPct` is slot-based; `completePct` is whole
  Students. Equal counts keep the Required Details order (not the exam picker's, as in #468).
- `studentMatchesRequiredDetailsFilter` takes the #468 filter keys: `info:<key>` for a detail,
  `group:info` (`INCOMPLETE_FILTER_KEY`) for Incomplete and the Info label. An unknown key matches
  nobody. Download List uses the same function (below).
- `requiredDetailsFilterLabel` words the filter bar from the fixed list, so it can name a detail
  nobody in view is missing.
- Counts follow Grade, Exam Preparing For **and search**; the summary card follows Grade and Exam only.
- The Grade and Exam Preparing For dropdown counts (#645, slice #655) follow each other's choice and the
  search, "All Grades" and "All Streams" included, but not the missing-detail filter. The options
  themselves come from the whole Program, so one stays listed, and selected, at 0. Physical-centre
  dropdowns keep counting every Student of the Program.
- The filter clears on a Program change, and when a grade or exam change, or refreshed roster data,
  leaves it matching nobody **in view (search included)**. Typing a search never clears it: the bar
  shows 0 instead, so clearing the search brings the list back.
- A chip, Incomplete or the Info label pressed on the Dropout tab opens the Active tab, the list it
  narrows (#667, `showActive` on `StudentTable`'s ref). Clear does not. The physical-centre table leaves
  the Dropout list open.
- With no Grade 11 or 12 Student in view it says "0 of 0 students have every detail" (never "Grade 10
  students"), with no percentage and no chips.
- Its buttons are 44px tall below the `sm` breakpoint; the physical-centre table's are unchanged.

## Download List (#645, slices #662 and #672)

`POST /api/school/[udise]/students/export` gives the Active sheet exactly the Students on screen.

- **No filter is in the web address (#672).** The search text can be a Student's name, Student ID, PEN,
  APAAR ID or a parent's phone number, and browser history, the downloads list and server access logs keep
  addresses. The tab submits a hidden form, so the browser still saves the file itself, with no new tab and
  no change of page. The route reads the form body only: a `?search=` is ignored, there is no GET (an old link
  gets a 405), and the answer is `Cache-Control: no-store`. Never log the body.
- The tab sends `grade`, `stream`, `search` (trimmed) and `missing` (the active filter key), each only
  when set. The route applies `matchesStreamFilter`, `matchesStudentSearch` and
  `studentMatchesRequiredDetailsFilter`, the functions the tab uses, so the two cannot drift. A key
  `requiredDetailsFilterLabel` does not know is a 400, as is a grade other than 11 or 12.
- Grade 10 % in Maths, Grade 10 % in Science and Missing details come after Student ID, so the older
  columns keep their positions. A Grade 10 % is written as a number, and blank when the stored value is
  not a whole number from 0 to 100 (it counts as missing).
- G10 board is "Full name (SHORT)" from `getG10Boards`, deactivated boards included. Blank and "Others"
  are blank; any other value is written as stored.
- CWSN is the stored answer alone: blank stays blank, even with a `PWD-` Category. Category is still
  written without the prefix.
- The Dropout sheet has the same columns and every NVS dropout, whatever the filters. Its Missing details
  is blanked by the route, not by the rule: a Student dropped from NVS can still be active in another
  Program, and the rule would count them.
- `displayDob` writes the calendar day the server read. `pg` gives a DATE as midnight **server time** and
  ExcelJS writes UTC, so passing it through puts the day before in the sheet on a server in IST. On UTC the
  two agree.
- Every column is at least as wide as its own heading plus the filter arrow (#667), so a new heading needs
  no width of its own. `COLUMN_WIDTHS` is for columns whose values need more.
- Access is unchanged (`requireStudentExportAccess`).

## NVS Enrollment end to end (#645, slice #663)

`e2e/tests/nvs-enrollment.spec.ts` has a short test per slice and one whole journey, "NVS Enrollment
journey": read the section, narrow by a chip, fill three details in Edit Student while the card and counts
follow, then download with a filter and a search and read the sheet. It runs at desktop and phone size.

- Its roster is `e2e/helpers/nvs-enrollment-fixtures.ts`: five counted Students, one in Grade 10 and one
  dropout. The expected numbers are counted by hand in the comment above the journey. Change a Student and
  recount; never take the numbers from the page or from `required-details.ts`.
- The E2E DB Service stub stores what LMS sends and checks nothing, so the journey does not prove DB Service
  accepts it. DB Service's own rules are tested in db-service#921.
- On a phone every control on the NVS tab is 44px tall and the page never scrolls sideways; the journey
  checks both. The filters, actions and card buttons get their height from `TAPPABLE_ON_PHONE`
  (`EnrollmentTabContent`) and the NVS card in `StudentTable`, under JNV NVS only.
- Release order (db-service#921 first) and the PR's Audience line are in `ROUTER.md`, Current Project State.

## Data completeness table (Enrollment tab, #468)

GitHub issue https://github.com/avantifellows/af_lms/issues/468 replaced the Admission row's two
percentages with a table that says **who is missing what**. Physical centres only (the issue says so
outright, and #395/#431/#434 each had to be gated afterwards); JNV NVS has its own section, above.

Three rows, built by `src/lib/data-completeness.ts`:

- **Info** — the fields the Programs team tracks: Date of Birth, Gender, Category, Parents Phone
  Number, Annual Family Income, Father Name, Mother Name, Address, Uniform Size, APAAR ID and
  PEN / Grade 10 Roll no. Confirmed with the issue author over the alternatives on 2026-10-26;
  Uniform Size was asked for on 2026-10-27, after the table reached staging. It is **one** chip for
  both sizes, not two: Edit Student collects them in a single Uniform Size section, and a Student
  with only a T-shirt size still can't have a uniform ordered. APAAR ID and PEN / Grade 10
  Roll no carry a lock, Edit Student being unable to change them; PEN and the roll number are **one**
  chip, since either identifies the Student to the board. The list can afford rarely-filled fields
  because each shows as its own chip; the single percentage it replaced had to be cut to five in #338.
- **Documents** — all seven types in `document-types.ts`, the two consents starred as required. The
  product call the old `% Docs` was waiting on. The **caste certificate is counted only for Students
  in a reserved category**: most states issue none to a general-category Student, so Gen, Gen-EWS,
  PWD-Gen, PWD-EWS and their case and "General" spellings are left out of its count, its denominator
  and its filter (`DOCUMENT_APPLIES_TO`, asked for on 2026-10-27). A Student whose category nobody
  has recorded stays counted — nothing rules it out, and the Category chip is where that gap shows.
  Where no Student in scope could produce one, the row says so rather than calling it complete, and
  those slots leave the percentage.
- **Exams** — **Grade 12 only** (`EXAM_REGISTRATION_GRADE`), one chip per exam the Student's Board
  Stream calls for (`STREAM_EXPECTED_EXAM_NAMES`), counting candidates with no registration for it.
  Grade 11 was in scope until the PR review (2026-10-28, decided by Pritam): they sit the exam next
  year, and counting them read ~0% at every centre — about 3,100 physical-centre Students, 1,617 of
  them in Grade 11. The narrower scope earns a note of its own ("Grade 12 only — 55 of 77 students")
  so a count of 40 isn't read against the Info row's denominator, and a roster with no Grade 12 at
  all says "Not expected yet" instead of showing a bare 100%. An exam no candidate is expected to sit
  gets a note ("NEET not expected — no Grade 12 Student on PCB or PCMB") rather than silently
  missing. A candidate with **no Board Stream** gets a chip of its own
  (`BOARD_STREAM_FILTER_KEY`, filed under Exams by `groupOf`): without a stream nothing can say which
  exams they owe, and Board Stream is not an Info item, so the gap used to appear nowhere on the
  table — 152 such Students in prod, 55 of them in Grade 12. A candidate owes either a Board Stream
  or their registrations, never both, so the row reads 0% when nobody has been streamed instead of
  the 100% that "no registration is expected" would otherwise give.

Open questions from the review, unanswered and not blocking: whether an exam should count as missing
only once its registration window is open (NEET's opens around February, so every PCB candidate
reads red until then), and whether registrations should be scoped to an academic year —
`student_exam_record` has no year column, so a 2024 registration counts as this year's. Prod holds no
exam registration for any current physical-centre Student; the only 4,227 rows are a Dec 2024 import.

Every percentage is **slot-based** (filled ÷ Students × items), not all-or-nothing, so it moves as
gaps close. Chips sort worst first and anything nobody is missing folds into "✓ N complete" with the
names on hover. Severity on the count pill is red from 50% and amber from 20% **of that item's own
denominator** (`CompletenessItem.expected`) — every Student in scope for a field or document, but
only the Students whose Board Stream calls for an exam. Ten of eleven PCB Students with no NEET
registration is a red chip; against the whole roster it would have read as a pale 10 of 77.

`missingKeysForStudent` answers both the counts and "is this Student in the filter", so a chip's
number and the roster it opens cannot disagree. Tapping a chip sets `restrictToGroupUserIds` on
`StudentTable` (active tab only — the table counts the active roster). That key is `group_user_id`,
not `student_pk_id`: the roster `LEFT JOIN`s `student`, so a row with no Student record still shows
a card and is still counted, and keying on the record id would count such a Student and then fail to
list them. A group label filters on "missing any item in this group". Filters compose with Filter by
Grade and Filter by Stream, and `filterSurviving` drops a filter a grade or stream change leaves
matching nobody. A scope with no Students says so rather than reporting 100% complete.

Documents arrive from **one bulk read** for the School, `GET /api/schools/[code]/document-status`
(see `data-access.md` §1). A failure never writes to `documents`: null (nothing read yet) keeps the row pending and
its group label disabled, because "missing any document" would otherwise match nobody and read as
"nobody is missing one"; a failed *re*fetch after an upload keeps the counts it already had and adds
a "couldn't refresh" note rather than blanking a table the PM is reading.

The **exam** read fails differently and now says so too (review finding, 2026-10-28).
`listExamSummariesForStudents` catches its own failure — the registrations are a display extra on a
page whose point is the roster — but it used to return an empty map, which is exactly what "nobody
has registered" looks like, so the row went red instead of reporting an error. It now returns
`{ byStudent, failed }`, `withExamRecords` carries `failed` to `SchoolRoster.examRecordsFailed`, and
`RosterPage` passes it to the table as `examsError`. Unlike the documents there is no earlier answer
to fall back on — the exam read happens once, with the roster — so the row shows the error, hides its
percentage and disables its group label rather than going stale.

## Settled Product Shape
- v1 is JNV PMU / JNV NVS only. In current LMS code this is `PROGRAM_IDS.NVS` (`64`, label `JNV NVS`) from `src/lib/constants.ts`.
- Rollout plan is staff/PMs first, then schools after real upload feedback. In the #155 implementation build, student writes are allowed only for `admin`, `program_manager`, and `program_admin`; teachers/staff roles and `read_only` users cannot create, bulk upload, edit, or dropout students. Issue #361 slice #367 adds `pmu_manager` and `pmu_govt_school_user` to `ALLOWED_STUDENT_ADDITION_ROLES` (ADR 0007, ADR 0006 as amended): Add Student, Bulk Upload, NVS dropout and undo, Download List, and phone correction/backfill still require a JNV School, the pinned NVS context, School scope and `students` edit (so `read_only` PMU users are refused) — except Download List, which for PMU roles only needs `students` view (`requireStudentExportAccess`, PR #376 QA), so a `read_only` PMU user can still export NVS Students. Other roles' `read_only` accounts still get no Download List. The roster's `canDropoutStudent` allowlist (`RosterPage.tsx`) includes both roles. Their general profile edits deny non-NVS programs via the pinned context, and centre-program dropout is unreachable. Audit `actor.role` carries the PMU role string (free text in DB Service). Covered through the real permission layer in `src/lib/student-addition-access.pmu.test.ts` and `src/app/api/school/[udise]/students/route.pmu.test.ts`.
- Both one-by-one add and bulk upload live inside `/school/[udise]`; there is no school selector.
- School is resolved from the page route context server-side. Never read school from the form or uploaded file. Ignore any school column if present.
- Bulk v1 uses an approved two-step `.xlsx`/`.csv` flow: selecting a file is inert; `Check spreadsheet` performs LMS-only local parsing/validation and writes nothing; Phone-mode duplicate phones are rejected on every matching row during Check, including when a matching row has other validation errors; Add repeats the same check and excludes those rows. Named example rows do not participate in duplicate detection; `Check & add students` re-runs the authoritative LMS checks and calls the existing DB Service create contract only for rows that remain ready. The final result is shown when returned; an unreadable or ambiguous response is an unknown outcome, so the roster is refreshed and no automatic retry is made. `Reset`/`Upload another` clears the selected file, check summary, result, and errors and allows the same file to be selected again. The check summary is read-only and explicitly shows total rows checked, passed spreadsheet checks, and rows needing correction. The second-step explanation names only the passed count and says existing students will be skipped. The final action is labelled Check & add students, without promising a created count. Excel workbooks using the built-in automatic encryption password are decrypted in memory before normal XLSX parsing; user-password and unsupported encryption return a clear error. Ordinary XLSX/CSV behavior is unchanged. No DB Service contract or database schema change is part of this flow; Check & add students writes only through the existing contract.
- Deferred v2 idea: LLM/fuzzy cleanup pre-pass that suggests fixes only. Never auto-commit generated corrections.

## Template Fields
Canonical v1 fields live in PRD §6.2. Use that table as the field/API/DB contract; the spreadsheet exports are supporting evidence only.

Current v1 fields:
- Grade -> `g12_graduating_year` context and grade enrollment
- Student Name -> `user.first_name` contains the full name in v1
- Date of Birth -> `user.date_of_birth`
- Gender -> `user.gender` (`Female`, `Male`, `Other`; legacy `Others` input normalizes to `Other`)
- Category -> `student.category`
- CWSN -> `student.physically_handicapped`, with Yes mapping the base category to its `PWD-*` value
- PEN -> `student.pen_number`; historical APAAR remains read-only identity context
- G10 board -> `CBSE` or `Others`; persist `CBSE` and map `Others` to `null`
- Grade 10 Roll no -> new DB Service field `student.g10_roll_no`; also used to compose `student.student_id` when present
- Board Stream -> `student.board_stream`
- Primary Exam preparing for -> `student.stream`
- Father Name -> `student.father_name`
- Parents Phone Number -> `user.phone`
- Yearly / Annual Family Income -> `student.annual_family_income`

Father Name is optional. Annual Family Income is optional in Bulk Upload (Approved mode) and required in Add Student since #645; when present it is validated against the dropdown.

Dropdowns come from the template exports. CBSE is the only board with an enforced numeric G10 roll format: exactly 8 digits without a leading zero. Other boards accept normalised alphanumeric Grade 10 rolls between 4 and 10 characters.

No open implementation decisions remain in the PRD. School-login support/recovery is an ops runbook detail and intentionally out of scope for this implementation artifact.

Audit minimums are decided in the PRD: capture actor, school/program scope, action, timestamp, upload id/filename/row counts for bulk, affected student identifiers, and important old/new values for edits/deletes.

For school-change boundary, v1 behavior is decided: same-school duplicate says the student is already part of this school and shows the Student ID; another-school duplicate shows existing-match details on UI and errors out. V1 does not transfer students between schools.

School-login ops details such as credential delivery, teacher/principal change, password loss, and school email access loss are out of scope for this PRD.

Edit/dropout scope is decided: the PM/staff rollout uses the same school-scoped flow intended for later school users. Allowed write actors can edit normal profile/detail fields, grade, and stream; grade/stream changes must re-derive batch using the PRD rule and commit atomically with the student update. Student ID, PEN, G10 roll, and historical APAAR cannot be edited after creation in v1. Dropout is program-specific: it ends only the selected program's current batch enrollment and group membership. Other programs, grade, school, and global student status stay active while any current program remains; global dropout happens only after the final program ends.

Enrollment date handling is decided: LMS supplies DB Service `start_date` and `academic_year`; schools do not enter them. For creates, `start_date` is the successful creation date in Asia/Kolkata as `YYYY-MM-DD`. `academic_year` is derived from that date using an April-March year: April 1 or later -> `YYYY-YYYY+1`, January-March -> `YYYY-1-YYYY`. Keep this in one shared LMS backend helper for one-by-one and bulk create, with tests around March 31 / April 1. Do not use the hardcoded `CURRENT_ACADEMIC_YEAR` constant or the client-only `StudentTable.tsx` dropout helper for create flows.

## Validation And Normalisation
- PEN or G10 Roll Number: at least one is required; both are allowed. PEN is exactly 11 digits and may start with zero. Keep PEN as text through forms, parsers, rejected-row CSVs, and the DB Service payload.
- Duplicate PEN, G10 Roll Number, and generated Student ID are blocked. Before any row is created, DB Service scans the full upload and rejects every row that shares one of those identifiers, including the first occurrence. The result names each duplicated identifier so the LMS can show the same reason on screen and in the rejected CSV. Historical APAAR is display-only for this NVS flow.
- Student ID is `<G12 passing-out year><normalised G10 roll>`, no separator, when G10 Roll Number is present. PEN-only rows leave `student.student_id` null.
- G12 passing year is derived from the active academic year, not hardcoded: Grade 11 -> academic-year start + 2, Grade 12 -> academic-year start + 1. For AY26-27 this means Grade 11 -> 2028 and Grade 12 -> 2027.
- G10 roll normalisation: CBSE preserves an exact eight-digit text value. Others removes non-alphanumerics, uppercases, removes leading zeroes, then requires 4-10 characters.
- Name normalisation: collapse spaces and proper-case words. Manual Add/Edit rejects a Student Name containing `.` with an explicit field error; bulk upload replaces each `.` with one space before normalisation.
- Father Name is optional text in bulk upload and has no letters-only validation.
- Parents Phone Number is exactly 10 digits without a leading zero in Add, Bulk, and Edit. Its user-facing validation message is `Enter a valid phone number`. Bulk DOB additionally accepts `D.M.YYYY`, `DD.MM.YYYY`, and two-digit years with `/`, `-`, or `.`; manual Add/Edit keeps the existing date formats.
- Bulk upload has no separate Grade selector; each nonblank row supplies Grade 11 or 12 and mixed-grade files are valid.
- The official workbooks contain an example row. Approved mode retains the original safeguard: before row limits, validation, totals, rejected-row generation, or DB Service writes, ignore any row whose trimmed Student Name is `Example Student`, PEN is `12345678910`, Grade 10 Roll no is `11111111`, or Parents Phone Number is `9999999999`. Phone mode ignores only the named `Example Student` row; a different Student row using the example phone `9999999999` is a visible local rejection, is included in totals/results/rejected CSV, and says that the phone matches the example row. This applies to both Excel and CSV retries.
- Batch assignment is system-driven from grade x `stream`, not `board_stream`. Derive the batch using NVS program + batch metadata only; require exactly one match.
- Auth group is the constant `EnableStudents`.

## LMS Code Context
- School page gate and enrollment tab live in `src/app/school/[udise]/page.tsx`.
- The page already resolves school by UDISE/code and checks `canAccessSchoolSync`.
- `students` feature access currently grants edit to all roles, and `read_only` downgrades edit to view in `getFeatureAccess`.
- Existing `NVS_GATED_FEATURES` does not include `students`, so Student Addition needs its own explicit `PROGRAM_IDS.NVS` allowlist check.
- `canAccessStudent(session, id, { requireEdit: true })` is the right pattern for generic existing-student writes. Student Addition existing-student writes use `requireStudentAdditionStudentAccess(session, studentPkId)`, which starts from the opaque Student PK, gates before route-level row lookup, requires `school.af_school_category = 'JNV'`, and checks school scope, `students` edit, actor NVS access, and current NVS Batch enrollment without querying or requiring a Centre.
- For create/bulk there is no existing student to resolve, so gate by resolved school: Google session -> resolved permission -> JNV school category -> allowed role -> `students` `canEdit` -> School/region scope -> actor NVS scope. The create gate does not query or require a Centre and ignores `school.program_ids`; non-JNV schools remain blocked.
- Slice #157 adds the shared LMS create gate in `src/lib/student-addition-access.ts`, client-safe field/identity helpers in `src/lib/student-addition-fields.ts`, and the IST enrollment date helper in `src/lib/lms-enrollment-date.ts`.
- One-by-one creation now uses `POST /api/school/[udise]/students`, which validates one canonical row, derives actor/school/program/start-date/academic-year server-side, and proxies DB Service `POST /api/lms/students/bulk-create-with-enrollments` with a single-row payload.
- Bulk creation uses `POST /api/school/[udise]/students` with a multipart `.xlsx`/`.csv` file and an explicit `action`: `validate` for the read-only LMS check summary, or `upload` for the authoritative re-check and create. LMS parses only the `Template` sheet, normalises real Excel date cells, validates mixed Grade 11/12 files with up to 200 nonblank rows locally, sends ready rows to the same existing DB Service endpoint only during `upload`, and merges local rejects with DB Service statuses.
- Before ExcelJS loads an `.xlsx`, LMS removes formatting-only blank cells and the empty rows they leave behind from the workbook's worksheet XML. This preserves real cell values and physical row numbers while preventing large preformatted blank ranges from exhausting the serverless request timeout. The 200-nonblank-row limit is unchanged.
- `GET /api/school/[udise]/students` serves the checked-in asset selected by `ACTIVE_REGISTRATION_MODE` after authorization: Approved mode keeps `src/assets/nvs-student-addition-template.xlsx`, while Phone mode serves the byte-identical HQ `src/assets/NVS_Lakshya_Data_Template_updated_19th_August_2026.xlsx` (SHA-256 `657f236c35bda1d01375126394091a68ff7a4e3753c8036a030835762739c6e7`) with its raw `x14:dataValidations`. Neither path generates or re-saves a workbook.
- Rejected-row CSV contains every row that was not created (`rejected`, `duplicate_in_file`, and `already_exists`), retains original row numbers and canonical inputs for the active mode, includes safe Student ID and school match context without Phone-mode restricted fields, escapes spreadsheet formulas, and can be uploaded directly through the same parser. When Phone-mode safe match context omits Student ID, LMS displays the submitted phone as `Student ID / Phone Number` in the UI and rejected CSV. Bulk progress counts only `created` rows as done; every other row remains to go.
- `Check spreadsheet` is a read-only LMS validation request and never calls DB Service. `Check & add students` sends the original file once with `action=upload`; the route re-runs authoritative checks and proxies only ready rows to the existing DB Service contract. Disable duplicate clicks and automatic retries. If the final response is unreadable or ambiguous, refresh the roster and report an unknown outcome—the DB Service work may still be in flight—then let the operator explicitly reset or re-upload the same file to reconcile. Closing the modal while adding must not start another request. Independent nonduplicate rows are processed concurrently in DB Service after the complete-file duplicate pre-scan so normal uploads finish within the gateway limit.
- Existing-Student conflicts distinguish a match in the target school from a match in another school. DB Service returns the matched identifier plus safe Student, latest School, Grade, Program, and Stream context; the Add/Bulk UI and rejected CSV show the relationship and available details. Missing School context stays explicitly unknown rather than being treated as a same-school match.
- The school enrollment tab shows `Add Student` and `Bulk Upload` only when the shared Student Addition gate passes and NVS is selected; the gate is Centre-free but JNV-only.
- `AddStudentModal` reuses the canonical validator and exposes PEN, CWSN, CBSE/Others, `Other`, and NDA. It shows local and safe upstream field errors inline, scrolls the form to the top when a submission error appears, previews the generated Student ID, and refreshes the roster after creation. Grade 10 Roll Number stays disabled until a board is chosen; changing the board preserves the entered value and blocks submit if the value is invalid for the new board.
- The post-create modal states whether a Student ID was generated and whether the student can log in with Student ID, PEN, or either identifier plus DoB.
- Admin Batch Management accepts `nda` as batch metadata stream so operators can configure the NDA batches required by student addition.
- Existing-Student Edit is program-general (restored 2026-07 after #162 had narrowed it to NVS-only): `PATCH /api/student/[id]` gates with `requireStudentEditAccess(session, studentPkId, programId)` — permission-matrix `students=edit` roles including teacher, program ownership of the body-supplied `program_id` with admin bypass, no JNV/NVS restriction — then proxies canonical changed fields plus the authorized `program_id` to DB Service `PATCH /api/lms/students/:student_id/update-with-enrollments` (whose NVS-only guard was removed in db-service #643; db-service prod must deploy before this path ships to prod). The shared field helper filters locked and ownership fields and applies the canonical name, contact, DOB, gender, CWSN/category, board, Grade 11/12, and NDA rules. Slice #300 adds server-inferred Phone Registration cohort handling: phone corrections use the existing strict NVS Admin/Program Manager/Program Admin gate and phone-mode canonical validation, carry the mode/version handshake for DB Service's atomic phone + Student ID contract, and render duplicate/mismatch failures clearly; active Phone mode rejects the three restricted fields before proxying. Slice #302 adds Approved-mode phone-cohort backfill: the same strict gate permits a blank PEN and/or G10 Roll once, keeps Annual Family Income editable after an identifier exists, validates the existing formats, carries the Approved mode/version handshake, refuses already-filled identifiers before proxying, and never includes Student ID in the payload. The roster shows Edit per row via `canEditStudentInSelectedProgram` (selected-program membership + `userCanManageProgram`), forwards the inferred flag, and EditStudentModal sends the roster's *selected* program — never `student.program_id`, which is a tiebreak pick that can differ on mixed-program students. The modal keeps Student ID and historical APAAR locked; non-cohort PEN/G10 remain locked, while Approved-mode phone-cohort backfill inputs are shown only when eligible and lock once filled. It hides restricted backfill inputs in Phone mode, explains phone-based login changes for the inferred cohort, and refreshes the roster after success.
- The enrollment tab uses all current batch program IDs, so a student enrolled in CoE and NVS appears in both program views and counts. Program-dropout audits provide `dropout_program_ids`, allowing the same student to appear as CoE Dropout and NVS Active at the same time.
- The enrollment tab applies Grade and Stream filters together. For NVS, allowed write actors can export an Excel workbook with `Active` and `Dropout` sheets: Active follows every filter on screen, while Dropout always contains every NVS dropout. The export mirrors the upload fields and appends historical APAAR ID and generated Student ID, then the #645 columns (see "Download List" above).
- Issue #351 slice #354: every program's Enrollment Stream filter, program-card counts, flagged count / "Showing X of Y", StudentTable filter, and the export's `stream` filter share one pure, client-safe rule in `src/lib/stream-rules.ts`. Streams match after trim + lower-case and group into one option per normalised key, labelled with the first-seen trimmed value. A "No stream (N)" option (sentinel `__none__`) appears when N > 0 and selects null, empty, or whitespace-only streams, including in Download List (`stream=__none__`). The export's "Primary Exam preparing for" formatter now lives there as `formatExamPreparingFor`.
- Issue #351 slice #358: for the NVS card (`selectedProgramId === PROGRAM_IDS.NVS`; StudentTable uses its `effectiveProgramId`), StudentCard shows the key field "Exam Preparing For" instead of "Program" and hides the expanded "Stream" detail. The Enrollment filter label becomes "Filter by Exam Preparing For:" and option labels are `formatExamPreparingFor(key)`, re-sorted by label; "No stream (N)" is unchanged. Non-NVS keeps "Program", "Stream", and first-seen trimmed raw labels.
- Enrollment toolbar (PR #376): Bulk Upload, Download List and Add Student are one `EnrollmentActions` group, always in that order, pushed right and wrapping as a unit. "Showing X of Y students" has its own line below, always rendered (`data-testid="enrollment-filtered-count"`, empty when no filter or search is active), so typing a search or picking a filter never moves the controls or the table.
- Issue #351 slice #359: the NVS-only Enrollment roster search (`searchQuery` state in `EnrollmentTabContent`, passed as StudentTable `searchQuery`) uses `matchesStudentSearch(student, query)` in `src/lib/stream-rules.ts`. It is a trimmed, case-insensitive substring match over `first_name + " " + last_name`, `student_id`, `pen_number`, `apaar_id`, and `phone`; an empty query matches everyone. It applies to the Active and Dropout lists together with grade, stream, and flagged-only, and it counts toward "Showing X of Y". Program-card counts ignore it; Download List carries it since #645 (slice #662), in the request body (#672). The query resets on program-card change and is forced to "" for non-NVS cards. The `/dashboard` `StudentSearch` is not reused.
- Dropout accepts the opaque `student_pk_id` plus an explicit `program_id`. NVS reuses the Centre-free JNV-only existing-Student gate and derives Student ID or PEN server-side; other Programs retain their existing Centre-based Program dropout gate and Student ID or historical APAAR fallback. Non-admin actors need the target Program in their resolved scope, while the existing global-admin exception remains for newer centre Programs that are not in the hand-maintained JNV Program constants. Both paths proxy LMS `POST /api/student/dropout` to the DB Service program-dropout contract at `PATCH /api/dropout`.
- Actor role gate differs by path (2026-07): NVS dropout stays admin/PM/PA/PMU-only (`requireStudentWriteActor`), but **Centre-program dropout follows the general `students=edit` matrix gate — teachers included** (`requireStudentProgramDropoutAccess` now uses `requireStudentEditActor`, mirroring the restored per-student Edit). Teachers had lost centre dropout in the July program-specific rework (`3386c35`) when it inherited the student-addition allow-list; per-program ownership (`actorHasProgramAccess`, admin bypass) still scopes a teacher to centres they manage. UI mirrors this: `StudentTable.canDropoutFromSelectedProgram` uses `canDropoutStudent` (admin/PM/PA/PMU) for NVS and `canEditStudent` (teacher-inclusive) for centre programs; NVS undo is unchanged.
- LMS-audited DB Service dropout closes only the selected program batch and its group membership. It preserves other program batches, grade, school, and global status; when no current batch remains it applies the existing global dropout flow. Generic non-LMS `/api/dropout` callers retain the existing global behavior.
- New LMS-audited NVS dropouts can be undone only in the same school and only when the exact prior NVS batch still exists, is open, and no other NVS batch is current. Undo restores that exact batch and membership; if NVS was the final active program, it also restores the exact school/grade records ended by global dropout and clears the generated dropout status. Legacy dropouts without the new audit metadata cannot be undone, and every undo writes a separate audit record.
- When the selected Program has no dropout rows, the enrollment tab falls back to Active and removes the stale `students=dropout` query parameter. Undoing the final visible dropout does the same immediately.
- `csv-parse`, `exceljs`, and `jszip` are installed in af_lms for upload parsing and blank-formatting compaction. Do not add runtime template generation or reintroduce the direct `xlsx` dependency. Rejected-row retry is CSV and includes every row that was not created.

## DB Service Context

### Measuring bulk-upload adoption

Source inspection on September 8 confirmed that `lms_student_write_audits`
records successful creations with action `student_bulk_create`, School
code/UDISE, upload ID/filename, actor, and timestamp. Both forms share this
action: file uploads use the LMS-generated `student-bulk-` upload ID prefix;
one-by-one adds use `single-student-` and filename `one-by-one`.
Count distinct `school_code` for file-upload creation audits in the chosen date
range to measure Schools with at least one Student successfully bulk-added.
Check-only requests and uploads creating zero Students leave no creation audit,
so these records cannot measure all attempted uploads.

Authorized production inspection at 2026-09-08 22:38 IST verified session and
transaction read-only settings, used the existing `query()` helper with one
connection and a 10-second statement timeout, and rolled back before closing.
All retained file-upload creation audits covered 337 Schools, 19,937 Students,
and 365 successful uploads. From September 7 00:00 IST, the counts were 333
Schools, 19,897 Students, and 358 successful uploads. These are dated snapshots,
not a live metric. Grouped School codes were unique and all matched School rows.
For future operator reads, configure `PGOPTIONS` with
`default_transaction_read_only=on` before importing `src/lib/db.ts`, set
`DATABASE_POOL_MAX=1`, verify read-only settings, use parameterized SELECTs,
and close the pool. Format UTC audit timestamps to IST in SQL to avoid the
local Node timezone interpretation of PostgreSQL timestamp-without-time-zone.

Repo: `/Users/deepanshmathur/Documents/AF/db-service`.

Existing endpoint: `POST /api/student/create-with-enrollments` in `lib/dbservice_web/controllers/student_controller.ex`.
- Validates `academic_year` and `start_date`.
- In practice, `start_date` is Ecto `:date` and must be ISO-castable; `academic_year` is required for non-auth-group enrollments but is only a string, so LMS must enforce `YYYY-YYYY` itself.
- Requires at least one of `auth_group`, `school_code`, `batch_id`, or `grade`.
- Enriches `grade` into `grade_id`.
- Creates/updates user + student through `Users.create_or_update_student`.
- Creates auth_group, school, batch, and grade enrollments through `Dbservice.DataImport.StudentEnrollment.create_enrollments`.

Important caveat: the endpoint documentation/error branch says "Student already exists", but the current code path calls `Users.create_or_update_student`, which can update an existing student instead of returning `:student_exists`. Do not use it as-is for this feature.

Final PRD decision:
- Add a dedicated create-only LMS bulk endpoint: `POST /api/lms/students/bulk-create-with-enrollments`.
- The one-by-one form sends a single-row payload to the same endpoint.
- Final row statuses are `created`, `duplicate_in_file`, `already_exists`, and `rejected`.
- Existing matches never update records. A consistent PEN or generated Student ID match returns `already_exists`; when both identifiers are supplied they must point to the same record and must not conflict with that record's stored non-null identifier. Safe match context can include Student ID, PEN, and historical APAAR.
- Each created row is transactional across user, student, auth-group enrolment, school enrolment, batch enrolment, and grade enrolment.
- Re-upload is idempotent: already-created rows return `already_exists`, with no duplicate and no overwrite. The two-step flow is LMS-owned: `validate` performs no DB Service call or write, while `upload` re-checks the file before using this existing endpoint; no DB Service or database schema change is required.

Existing-student NVS edit is atomic and program-scoped without a Centre requirement: DB Service requires current Program 64 and exactly one current NVS batch, replaces only that program's batch enrollment/group membership, and leaves other programs untouched. It compares submitted grade/stream values to current values before planning enrollment changes, derives the graduating year from `academic_year`, and rejects invalid phone/DOB values at the service boundary.

DB Service implementation now includes the PEN/G10 fields, the dedicated create-only bulk endpoint, atomic existing-student edit, and program-specific LMS dropout described above. LMS validates first; DB Service enforces uniqueness, no-overwrite ownership, per-row transactions, and structured duplicate/existing/rejected results.

The #231 DB Service follow-up aligns service-boundary PEN validation with LMS by accepting any exact 11-digit text, including a leading zero. It also owns the full-upload duplicate pre-scan, final identifier-conflict messages, and the generic creation-failure message. LMS and DB Service changes must deploy together for complete end-to-end behavior.

## Manual QA Evidence
On 2026-07-16, the stacked LMS and DB Service PRs were exercised together in Playwright against an isolated clone of the local database. The clone was migrated before startup; the source database was not changed.

Passed browser checks covered:
- Admin and Program Manager NVS add/bulk/edit/dropout access on a Centre-free JNV school; Teacher and read-only users could view but had no write controls.
- Grade 11 and Grade 12 creation, PEN-only creation, CBSE and Others roll handling, `Other` gender, CWSN `PWD-*` mapping, NDA selection, and DOB normalisation for slash and dash inputs.
- Exact template download bytes and sheet names, old APAAR-template rejection, mixed-grade bulk results, duplicate handling, rejected-row CSV availability, and preservation of original rejected values.
- Locked Student ID, PEN, G10 roll, and historical APAAR in Edit; grade/stream edits re-derived only the NVS batch.
- Program-specific dropout ended NVS while leaving a second CoE enrollment current.
- Non-JNV schools did not expose NVS add/edit controls and retained existing centre-program admin dropout controls.
- Desktop and 390px mobile layouts had no horizontal overflow; key pages and modals produced no browser console or page errors.

NDA batch metadata is an operational prerequisite. The isolated QA database used one Grade 11 and one Grade 12 NDA batch fixture because the shared local snapshot did not yet contain the planned NDA batches.

On 2026-07-17, the follow-up feedback was browser-tested again with Playwright against a freshly recreated E2E database. Combined Grade/Stream controls, the two-sheet NVS download, final APAAR/Student ID columns, leading-zero input blocking, and absence of page errors passed. The first run exposed that live Postgres can return DOB as a `Date` rather than a string in the export path; the route was fixed to support both representations and the browser check then passed.

On 2026-07-23, the #228 LMS follow-up was manually checked in Chrome against an isolated E2E database. The stale empty-dropout URL fell back to Active and cleaned the query string, the leading-zero PEN remained intact and valid in Add Student, and enrollment/add/bulk layouts had no horizontal overflow at desktop or 390px. The replacement workbook opened in Quick Look; automated workbook tests verified its sheets, Grade 12 example row, text PEN cells, and DOB/PEN/phone validations.

On 2026-07-24, staging tracing isolated the intermittent bulk timeout to ExcelJS spending 41.8 seconds building 26,000 mostly blank formatted cell records from the reported workbook; session, file read, DB Service, and response work together took under 200 ms. The blank-formatting compaction regression test preserves an actual row at physical row 47, and the exact reported workbook parsed locally in 33 ms with the expected two accepted and five ignored example rows.

## Batch Mapping
Initial prod check showed `batch.metadata.grade + batch.metadata.stream` was ambiguous for NVS because both old `EnableStudents_11_25` / `EnableStudents_12_25` batches and new Lakshya `2027` / `2028` batches carried the same metadata. The team cleared conflicting metadata on the old batches; prod recheck on 2026-06-30 showed exactly one matching NVS batch for each v1 Grade x Primary Stream pair.

Final PRD rule: derive by `program_id = 64`, metadata grade, and metadata stream. Do not use `end_date` or `inserted_at` as a tie-breaker in v1. If zero or multiple batches match, reject as a system configuration error.

Expected AY26-27 derived values from current DB data:
- Grade 12 Engineering -> stream `engineering` -> `EnableStudents_TP_2027_engg_A001`
- Grade 11 Engineering -> stream `engineering` -> `EnableStudents_TP_2028_engg_A001`
- Grade 12 Medical -> stream `medical` -> `EnableStudents_TP_2027_med_A001`
- Grade 11 Medical -> stream `medical` -> `EnableStudents_TP_2028_med_A001`
- Grade 12 CA -> stream `ca` -> `EnableStudents_TP_2027_ca_A001`
- Grade 11 CA -> stream `ca` -> `EnableStudents_TP_2028_ca_A001`
- Grade 12 CLAT -> stream `clat` -> `EnableStudents_TP_2027_clat_A001`
- Grade 11 CLAT -> stream `clat` -> `EnableStudents_TP_2028_clat_A001`

Assume the team will correct the old batch-id spelling typo before implementation. `No stream` is out of v1.

## PR #323 presentation QA follow-up (2026-09-12)

Manual Brave QA found repeated field labels in correction CSVs and awkward period-semicolon separators between errors. Correction exports now retain already-labeled messages (including the shorter Annual Family Income label), while unlabeled service messages still receive their column label. Preview/final issue cells and CSV error columns use line breaks between messages. Actual local Brave recheck confirmed the downloaded multi-error CSV matches the issue cell exactly and Check makes no DB Service calls. All data used was synthetic; backend writes remain stubbed locally.

Verification after the presentation fixes: 3,820 unit tests passed (3 skipped); lint passed with the same 15 existing warnings; production build passed. Regression coverage asserts exact decoded CSV messages for every choice field in both modes, including multiline submitted values, and line separation in preview/final UI cells.

A further presentation pass replaces the dense preview/final issue text with separate list items and subtle dividers. Unsupported choices show a bold field name, the rejected value, and smaller muted allowed values below. Other error messages remain intact in their own sections. The scrollable results area is taller (24rem). Local Brave desktop/390px checks preserved all seven synthetic errors; the 3,820-test suite, lint (existing warnings only), and build passed again. CSV formatting is unchanged.

## September release and QA record

On 2026-09-07, the user authorized both merges and DB Service main → release
promotion. LMS #304 merged as `a34364c940de218c95c2560a3d7e16bf46c454a2`;
Amplify production job 147 completed BUILD, DEPLOY, and VERIFY successfully.
DB Service #713 merged to main as `306909d802fccde51890d7c1e9ea7d64dab5440a`,
then release-promotion PR #723 merged as `4462d37950b1bdee16ac23ca9b57a850a58df08d`.
The EC2 production workflow 34119216236 succeeded; its logs confirm the checkout
advanced from `9abb3a3` to `4462d37`. At that deployment, production used the push-to-release EC2 workflow; the
separate production ECS workflow was manual-only.
Both `https://lms.avantifellows.org` and DB Service `/api/health` returned HTTP 200.
Authenticated probes against non-existent Student 0 confirmed missing mode
returns 409 `registration_mode_mismatch`, while phone/version 1 passes the mode
check and returns 404 `not_found`, without modifying any production Student.

The September 7 staging regression for LMS #304 / DB Service #713 exercised
non-EnableStudents name edits through the real LMS API and Centre Edit controls,
plus Portal login with unchanged Student ID/DOB. Synthetic records were restored;
expected update timestamps and audit history remained. This did not complete the
separate EnableStudents phone-login gate.

LMS #323 merged on September 16 as `dc0923aa68b036ba41e0a83fa755807a33e1d9b7`.
Local validation included 3,822 passing unit tests (3 skipped), lint with no errors,
and staging QA. Duplicate CSV labels and period-semicolon separators found during
QA were fixed before merge; main's validation behavior above is authoritative.
Production rollout completion for #323 was not verified in these retained notes.

## DB Service status history and repair handoff

GitHub status rechecked September 23: combined #731 is closed as superseded by
#735 (timestamp fix, merged September 17), #736 (status history, merged September 23
as `2df0e522`), and #737 (guarded historical repair utilities, merged September 23
as `2bea0794`). Both September 23 merges were explicitly requested, had successful
head CI and no conflicts, and used merge commits in stack order. After #736 merged,
#737 automatically retargeted to main and was checked again before merging.
These are DB Service PR numbers.
Their implementation and utility READMEs belong in that repository; this section
records the LMS integration and historical QA. Merge does not establish deployment
or authorize historical repair.

The initial read-only deployment check on September 23 found the last production
deploy at `release` SHA `3f82649b`, before #736/#737 merged. On the user's
instruction, main was merged into release as `1f70b41a` with no conflicts. The
release diff consisted of #736/#737's status history and repair utilities;
formatting, 71 repair integration tests, and 126 related service tests passed.
[The EC2 production deploy](https://github.com/avantifellows/db-service/actions/runs/35871098883)
completed successfully at that SHA. Its SSH log shows a fast-forward from
`3f82649b` to `1f70b41a`; the live health and database-readiness endpoints
both returned 200 afterward. This deployed code only; no historical data repair
or downstream reporting refresh was run.

The #736 change creates current status enrollment history on LMS Add/Bulk and a
new period on full-dropout undo; program-only dropout/undo preserves status history.
Local and staging lifecycle checks covered Add/Bulk, cancellation, repeated full
cycles and program isolation. Review fixes use the captured UTC operation time and
reject duplicate status titles. These changes are merged into main; production
deployment was not verified during the merge task, and no historical repair ran.

Known unresolved limitation: DB Service #736 accepts a future dropout `start_date`.
Undoing before that date can end the dropout period before its own start and
create overlapping status periods. The owner acknowledged this issue and explicitly
deferred its fix; resolving the review discussion did not mean the defect was fixed.
The earlier lifecycle QA does not establish correctness for this sequence. Retain
it in future merge/deployment decisions; a follow-up could reject future dropout
dates or reject undo before the recorded dropout date. This documentation change
does not implement either fix or alter the decision to defer it.
See the [original finding](https://github.com/avantifellows/db-service/pull/736#discussion_r4024481795)
and [recorded deferral](https://github.com/avantifellows/db-service/pull/736#discussion_r4024620027).

September 17 local rehearsal of #737 covered the 37,255 LMS-created Students in
academic year 2026–2027, with five separate evidence-validated groups:

- 36,817 enrolled Students missing status history: insert their original enrolled period.
- 152 confirmed accidental dropout/undo cases: retain continuous enrollment by
  correcting the existing erroneous status row with an explicit before/after audit.
- 284 single-dropout cases: add only the missing ended pre-dropout enrolled period.
- One repeated dropout/undo/dropout case: reconstruct the two missing ended periods
  while preserving both dropout rows; reject a second dropout row predating undo.
- One individually approved missing-audit exception: pin its exact source records
  and document the DB-evidence fallback; this is not a general audit bypass.

School-ID differences were separated from status repair, not silently repaired or
used as a blanket exclusion. Combined local verification found one matching current
status for every cohort Student (36,969 enrolled / 286 dropout). All groups had zero
remaining targets and reruns were idempotent. Subsequent timestamp apply/replay covered
1,605 proposals while preserving the 152 actual correction times and all non-target
columns. Final utility checks passed 71 tests; the service suite had one known,
unchanged fetch-data fixture assertion failure (827/828 passed). No production
historical repair was performed by this work.

The September 17 attendance investigation traced 96 Grade 11 Students across
Paschim Champaran and Kalaburagi 2 to ended dropout history overriding their enrolled
Student status in reporting. All 96 belonged to the 152 accidental cases and became
enrolled in the combined local rehearsal. Timestamp repair alone cannot fix this;
production status repair and downstream Airbyte/models/attendance/cache refresh were
still outstanding in that investigation. No dashboard filter change was proposed.

September 23 fresh read-only production dump and separate local QA clone recounted
37,892 LMS-created 2026–27 Students, split into 37,394 with no status history,
243 dropout/undo cases, 253 single-dropout cases, and the same two singleton
cases. The 91 added undo cases were not covered by the earlier decision that the
152 dropouts were accidental: 33 were previously single dropouts undone on
September 22; 58 had dropout and undo on September 20. Each has one current
School: 58 at JNV Mainpuri (Lucknow region), 33 at JNV Warangal (Hyderabad
region). School attribution uses current School enrollment. The first local
rehearsal held those 91 out and found 1,705 proposed timestamp fixes. The user
then confirmed all 91 dropouts were mistakes. On a fresh clone, all 243
accidental cases were corrected to continuous enrollment alongside 37,394
missing-status backfills, 253 pre-dropout periods and both singleton repairs.
Every status group has zero remaining targets and all 37,892 cohort Students
have one matching current status. Full-table comparisons and replay checks passed.

After the complete status cleanup, the fresh timestamp report had 1,647
proposed cohort targets, 243 corrected status rows to preserve and 342 already
equal/later. All 1,647 applied and replayed locally; the final cohort report
has no proposed or unresolved targets. The initial 1,705 count was provisional
and is superseded by 1,647. One global timestamp coverage issue and 20
unresolved targets are outside this cohort. The 71 utility integration tests
passed. No production repair, deployment confirmation, warehouse sync, or
dashboard refresh occurred. Private QA evidence:
`../release-records/repair-retest-confirmed-20260923/QA.md`.

Evidence is kept privately in the sibling `release-records/` directory, especially
`lms-status-combined-20260917/QA.md`, `nvs-attendance-root-cause-20260917/report.md`
and `lms-pr323-manual-qa-20260912/`. Read the DB Service utility README and
[local rehearsal runbook](../patterns/local-enrollment-repair.md) before repeating
any repair. Local testing does not authorize production apply.
