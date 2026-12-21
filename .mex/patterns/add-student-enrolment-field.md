---
name: add-student-enrolment-field
description: Add a field to the Student Enrolment form. It is always a coordinated AF LMS + DB Service change, because the LMS ingestion endpoint rejects a row key it does not know.
triggers:
  - "add a field to enrolment"
  - "student enrolment field"
  - "new student field"
  - "add dropdown to add student"
edges:
  - target: context/student-addition.md
    condition: for the full enrolment, bulk-upload and Registration Mode contract
  - target: patterns/db-service-write.md
    condition: when the field also needs to be editable after enrolment
  - target: context/conventions.md
    condition: for the closed-code-set rule a dropdown field must follow
last_updated: 2026-12-15
---

# Add a field to the Student Enrolment form

## Context
The Add Student form posts to `POST /api/school/[udise]/students`, which validates the row
and proxies it to the DB Service at `/lms/students/bulk-create-with-enrollments`. That
endpoint (`lib/dbservice/lms_student_ingestion.ex`) builds the student attributes from a
**literal map** — a key it does not name is dropped in Approved mode, and under the active
Phone Registration Mode it is worse: any key outside `@phone_allowed_row_keys` rejects the
whole row with `"Unknown fields are not allowed in phone mode: <key>"`.

So a column existing on `student`, and even being cast by `Student.changeset`, is **not**
enough. `Student.changeset` covers `PATCH /student/:id` (Edit Student); it does not cover
enrolment. Check `lms_student_ingestion.ex` directly, never the schema alone.

**Add Student and Bulk Upload have different fields (#645).** Both reach that endpoint through the same
LMS route and validator, but Add Student asks for all 13 Required Details: both Grade 10 %, a board from
`g10_boards`, and Annual Family Income **in Phone Registration Mode too**. Bulk Upload keeps its template:
CBSE / Others, no Grade 10 %, and no income in Phone mode. Decide which of the two a new field is for.

## First decide which screen the field belongs on
Add Student is **not** enabled for physical centres: their Students are captured and edited
entirely through the Enrollment tab's Edit Student modal. A field put only on Add Student
therefore reaches the online-centre cohort alone. Ask who fills it in before choosing:

- **Needed for every Student, or correctable later** → Edit Student. It is two forms (#645): physical
  centres' in `EditStudentModal.tsx`, JNV NVS's in `edit-student/NvsEditStudentForm.tsx`; the values
  and checks are shared in `edit-student/use-edit-student-form.ts`. Add the field to the form(s) it is for.
  In the NVS form each detail saves on its own: say when in `edit-student/use-nvs-edit-student-form.ts`.
  This is the `PATCH /api/student/[id]` path; it needs only the column and the
  `Student.changeset` cast on the DB Service, so there is **no coordinated release**. Add the
  key to `LmsStudentEditPayload` and `STUDENT_EDITABLE_FIELDS`, canonicalize it in
  `canonicalizeStudentEditPayload`, add it to `STUDENT_COLUMNS` in `school-students.ts` (which
  covers the school and centre rosters together) and to the `Student` type, then render it.
  A roster goes to the browser whole: a field for one audience only must also be dropped on the server for
  everyone else, as `withoutGrade10Percentages` does for the NVS Grade 10 marks (#668).
  Issue #395 / PR #407 is the worked example.
- **Must be captured at enrolment itself** → the Add Student form, with the coordinated
  DB Service ingestion change below.
- Both screens is fine, but it is two contracts, not one.

## Steps (enrolment form)
1. **DB Service first.** Confirm the column, its CHECK constraint and the `changeset` cast
   exist. Then in `lib/dbservice/lms_student_ingestion.ex`:
   - add the key to `@phone_allowed_row_keys`;
   - add it to the `"student"` attrs map in **both** `normalize_phone_row/2` and
     `normalize_row/2`;
   - add a `validate_*` clause to **both** `classify_phone_row/3` and `classify_row/3` so an
     unsupported value gets a named error instead of the generic
     "Student could not be created. Please contact the admin" from the failed `Multi`.
2. **A closed set lives in one client-safe `src/lib/*` module** (`uniform-sizes.ts`,
   `exam-tracks.ts`): codes + type guard + display labels, no server-only imports. If the
   form offers only part of the stored vocabulary, name that subset in the same module.
3. `src/lib/student-addition-fields.ts`: add the key to `StudentAdditionInput` and
   `LmsStudentAdditionRow`, then canonicalize it in `validateStudentAdditionInput`. **If it is
   not a bulk-upload column**, check it and put it in the row only under `options.addStudent`,
   which the form and the single-Student route pass and Bulk Upload never does. Omit an
   optional blank from the row rather than sending `""`.
4. `src/components/enrollment/AddStudentModal.tsx`: add the key to `FIELD_LABELS` (form order:
   the footer names fields at fault in it) and render the control. Only a field Phone mode must
   not send goes in `fieldsForRegistrationMode`.
5. Only touch `getStudentAdditionUploadColumns` if the field really belongs in bulk upload;
   that list is the template contract and the static workbook must be regenerated with it.

## Gotchas
- **The two repos must deploy together.** The LMS change alone breaks Phone-mode enrolment
  for every row; the DB Service change alone is inert. Same shape as the Registration Mode
  handshake in `src/lib/registration-mode.ts`. When DB Service goes first and stays compatible with the old LMS,
  release it all the way (staging, then `release`) before the LMS PR: #645 does this with db-service#921, as
  LMS also reads its `g10_boards` table.
- **Store the code, not the label.** A dropdown whose option text carries extra context (a
  measurement, a full exam name) still submits the bare code the CHECK constraint accepts.
- An approved-mode test in the DB Service suite must call
  `LmsStudentRegistrationMode.put_test_active_mode("approved")`, or it gets a 409 mismatch.
- A field added to the form but not to Edit Student can never be corrected afterwards, and
  never reaches a physical centre at all — decide which screen it belongs on explicitly
  rather than by omission. Issue #395 shipped to Add Student first and had to be moved.

## Verify
- [ ] `@phone_allowed_row_keys` names the key, and both normalize functions map it.
- [ ] Both classify pipelines reject an unsupported value with a named message.
- [ ] A Phone-mode ingestion test asserts the value persists (not "unknown field").
- [ ] The LMS row omits the key when the field is blank and optional.
- [ ] An Edit Student field is in the E2E stub's `EDIT_STUDENT_FIELDS` (or `EDIT_USER_FIELDS`) in
      `e2e/helpers/db-service-stub.mjs`; a key missing there is dropped without an error. The stub checks nothing
      DB Service checks, so its rules need their own tests there.
- [ ] A new NVS Required Detail also needs the hand-counted numbers in `e2e/tests/nvs-enrollment.spec.ts` recounted.
- [ ] The existing Bulk Upload tests pass unedited, unless the field is meant for the template.
- [ ] `npm test`, `npm run lint`, `npm run build`, and `mix format --check-formatted` pass.

## Debug
- Every Phone-mode row rejected as "Unknown fields are not allowed" → the key is missing
  from `@phone_allowed_row_keys`.
- Row created but the value is null → the key is missing from the `"student"` attrs map.
- "Student could not be created. Please contact the admin" → the `Student.changeset`
  validation failed; add the explicit `validate_*` clause so the message names the field.

## Update Scaffold
- [ ] Record the new field and its coordinated-release requirement in
      `context/student-addition.md` and the ROUTER's Current Project State.
