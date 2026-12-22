# AF LMS

Student enrollment management and PM school-visit tracking for Avanti Fellows — a nonprofit running supplemental education programs in Indian government schools.

## Language

### Enrollment & School

**School**:
A government school enrolled in an Avanti Fellows program, identified by UDISE code.
_Avoid_: Institution, center

**Centre**:
An Avanti billing and funder-facing operational unit that may be linked to a School but can differ from school boundaries.
_Avoid_: Center, School

**Student**:
A learner enrolled at a school, linked via `group_user` membership.
_Avoid_: Learner, pupil

**Batch**:
A grouping of students within a school for program delivery.
_Avoid_: Cohort, section

**Program**:
An Avanti Fellows delivery model within a school, such as CoE, Nodal, or NVS.
_Avoid_: Course, stream

**Registration Mode**:
The complete set of rules used by JNV NVS Add Student and Bulk Upload for new Students, including accepted fields, Student ID creation, duplicate checks, and the upload template.
_Avoid_: Template type, upload mode, School-selected mode

**Phone Registration Mode**:
The temporary Registration Mode in which JNV NVS registration does not collect PEN or Grade 10 Roll Number and uses the 10-digit parent phone number, starting from 6 through 9, as the Student ID. Annual Family Income was held back with them until HQ approved it (issue #645); it is now collected.
_Avoid_: Phone-only login, temporary Student ID

**Required Details**:
The 13 details every active Grade 11 or 12 JNV NVS Student must have: Student Name, Grade, Date of Birth, Gender, Category, Parents Phone Number, Exam Preparing For, CWSN, Annual Family Income, Board Stream, G10 Board, Grade 10 % in Maths, and Grade 10 % in Science. A Student with any of them blank is incomplete.
_Avoid_: Mandatory fields, Info items (the physical-centre completeness list)

**CWSN**:
Whether a Student is a child with special needs: Yes, No, or not yet answered. A Yes is carried in the stored Category as the `PWD-` prefix.
_Avoid_: PWD as a separate field, physically handicapped

**G10 Board**:
The board a Student passed Grade 10 under, chosen from the board list (43 boards, kept in a database table that LMS and DB Service both read) and stored as that board's short form. "Others" is an older value that names no board and counts as missing.
_Avoid_: School board, Board Stream

**Exam Preparing For**:
The competitive exam a JNV NVS Student is preparing for, such as Engineering, Medical, CA, CLAT, or NDA. It belongs to the Student, not to a Centre, and is distinct from an Exam Track.
_Avoid_: Stream (for NVS), target exam, Exam Track

**Centre Exam Track**:
An Exam Track assigned to one Centre for one Grade. A Centre and Grade can have one or more Centre Exam Tracks.
_Avoid_: Centre Stream, Program, generic JEE

**UDISE Code**:
A unique government-issued identifier for a school.
_Avoid_: School ID, school code (internally `school.code` is a separate field)

### Curriculum

**LMS Curriculum Log**:
A soft-deletable dated record of curriculum activity for a school, program, grade, subject, and exam track. A regular teaching entry has duration and covered topics; cancellation and doubt-solving entries have narrower data and do not change Curriculum Progress.
_Avoid_: Teaching Session, Session, Class Log

**Class Cancellation Log**:
An LMS Curriculum Log that records that a class for one Chapter was cancelled on a date within the selected curriculum scope.
_Avoid_: Cancelled teaching, zero-hour class

**Doubt Solving Log**:
An LMS Curriculum Log that records doubt-solving duration for one chapter on a date within the selected curriculum scope.
_Avoid_: Revision class, curriculum teaching log

**Chapter Completion**:
The current state that a chapter is complete for a school, program, and exam track.
_Avoid_: Completed log, topic coverage

**Curriculum Progress**:
A summary of covered topics, teaching time, and chapter completion for a school-program-grade-subject-exam-track selection.
_Avoid_: Progress record, saved progress

**Curriculum Summary**:
A top-level read-only dashboard for reviewing each Summary Class's progress against its Curriculum Plan, including Chapter Test Status.
_Avoid_: Curriculum tab, curriculum report, curriculum overview

**Summary Class**:
The group of students a Centre teaches together in one Grade: a single Exam Track, or JEE Main or JEE Advanced taught with NEET as one shared class.
_Avoid_: Merged stream, combined batch, School row

**Primary Exam Track**:
The Exam Track whose prescribed lecture time a Summary Class uses: the JEE track (JEE Main or JEE Advanced) for a shared class with NEET, falling back to NEET for a Chapter the JEE track doesn't cover, otherwise its only Exam Track.
_Avoid_: Main stream, default track

**Exam Track**:
The exam-specific curriculum lens used by a Centre, such as JEE Main, JEE Advanced, NEET, CET, or Math Foundation.
_Avoid_: Stream, orientation

**LMS Chapter Exam Config**:
An exam-track-specific configuration for a chapter that records whether it is in syllabus, the prescribed lecture time, and the coverage order.
_Avoid_: Timemap, chapter requirement

**Curriculum Config Management**:
An admin-only workflow for changing LMS Chapter Exam Config values that affect all schools using the configured chapter and exam track.
_Avoid_: Curriculum logging, school curriculum setup

**Curriculum Plan**:
An Admin-authored plan for one academic year and Grade that gives Chapters of its served Exam Tracks a Chapter Due Date and ends on its Plan Closure Date.
_Avoid_: Timeline, schedule, pacing plan, Timemap

**Chapter Due Date**:
The date by which a Curriculum Plan expects a Chapter to be taught and marked complete.
_Avoid_: Deadline, target date, test date

**Chapter Test Date**:
The optional date on which a Curriculum Plan expects a Chapter's Chapter Test to be held, normally the day after its Chapter Due Date.
_Avoid_: Test due date, exam date

**Plan Closure Date**:
The date after which a Curriculum Plan is Closed and the next academic year's plan can take over.
_Avoid_: End date, expiry, plan completion

**Plan Assignment**:
The link that makes one Curriculum Plan the plan for one Centre and Grade.
_Avoid_: Plan mapping, plan allocation

**Chapters Behind**:
The count of a Centre and Grade's Chapters whose Chapter Due Date has passed without Chapter Completion.
_Avoid_: Delay, lag, overdue chapters

**PCM Behind** / **PCB Behind**:
A Summary Class's Chapters Behind in Physics, Chemistry and Maths (PCM) or in Physics, Chemistry and Biology (PCB); Chapters of any other subject count in neither.
_Avoid_: Stream behind, Behind total

**Chapter Test**:
A quiz session of a CMS chapter test, attributed to one Chapter and to the Centre and Grade whose batches it was created for.
_Avoid_: Unit test, chapter quiz, combined chapter test

**Chapter Test Status**:
Whether a Chapter's Chapter Test is Conducted (a session has ended), Scheduled (a session exists but has not ended), Overdue (no session seven days after the Chapter Test Date), or Not due.
_Avoid_: Test completion, test done

### Assessments

**System-wide Mandated Test**:
A test whose test purpose is `system_wide_mandated`, distinct from a System-wide Optional Test (`system_wide_optional`). It is the only kind of test the JNV NVS Performance view reports.
_Avoid_: Mandatory test, official test

**Monthly Test**:
The set of System-wide Mandated Test Papers that JNV NVS Students sit in one month, named for that month, such as "October".
_Avoid_: Test set, monthly mandated test, test (for the whole month's set)

**Paper**:
One System-wide Mandated Test session inside a Monthly Test, such as "NVS G11 NDA October Test".
_Avoid_: Test (for one session), quiz, stream paper

**Paper Series**:
The same Paper across Monthly Tests, such as "Grade 12 · JEE": the Papers that share a grade and a name label.
_Avoid_: Paper (for the line across months), sitting (for one Paper in the series), test series

**Struggled**:
A Student struggled on a Paper if they opened it and their marks are zero or below, whether or not they submitted.
_Avoid_: Failed, weak student, low scorer

**Under 90 Min**:
A mark on a Student who spent less than 90 minutes on a Paper, whatever the Paper's allowed time.
_Avoid_: Rushed, early leaver, fast finisher

**Weak Subject**:
A subject of a Paper in which the School's average score is below 20%.
_Avoid_: Low subject, poor subject

**Chapter To Focus On**:
A chapter of a Paper in which the School's average score is below 20%.
_Avoid_: Weak chapter, focus chapter

**Test Attendance Tab**:
The School page tab that shows, for each JNV NVS Student, whether they opened and submitted each Monthly Test.
_Avoid_: Attendance tab, test tracking tab, live tracking

**Test Attendance Status**:
A Student's state for one Monthly Test: Yet to start, In progress, or Submitted while it is running; Absent, Opened not submitted, or Submitted once it has closed.
_Avoid_: Present, No Test Attempt, attempt status

**Attended**:
A Student attended a Monthly Test if they opened any of its Papers, whether or not they submitted.
_Avoid_: Present, appeared, took the test

**Follow Up Tag**:
A mark on a Student who was Absent in at least 2 of the last 3 closed Monthly Tests they are counted for.
_Avoid_: At risk, needs-intervention flag, chronic absentee

**Not Submitting Tag**:
A mark on a Student who opened but did not submit in at least 2 of the last 3 closed Monthly Tests they are counted for.
_Avoid_: Incomplete, dropout risk

### NVS Exam Data

**Exam Data Tab**:
The School page tab where a JNV NVS School records, for each competitive exam, which of its Grade 12 Students applied.
_Avoid_: Exams tab, exam registration tab, application tracker

**NVS Exam**:
One entry in the list of competitive exams that JNV NVS Schools record applications for in an academic year, such as "JEE Mains Session 1" or "NEET", with its own registration window. It is named after its row in the `exam` table, plus the session where it has one.
_Avoid_: Exam (unqualified), exam occurrence, competitive exam (for a list entry)

**Exam Application**:
What has been recorded for one Student and one NVS Exam: that the Student applied, with the application number, or did not apply, with an optional reason.
_Avoid_: Exam registration (an Exam Application may record that the Student did not apply)

**Exam Application Status**:
A Student's state for one NVS Exam: Applied, Not applied, or Not recorded when nobody has entered anything yet.
_Avoid_: Registered, pending, blank

**In To record**:
Whether an NVS Exam shows as a card under "To record" on the Exam Data Tab, so Schools are asked to record it now. It is on while the NVS Exam is visible, both registration dates are set, the opening date (IST) has come, and no Admin has switched it off. An Admin's manual off is the one stored value, `to_record_off` on `lms_nvs_exam_config`; everything else is worked out from the dates and visibility on the day.
_Avoid_: active, enabled, live, collecting

### Visits & Actions

**Visit**:
A PM's physical school visit record. Two-state lifecycle: `in_progress` → `completed`.
_Avoid_: Inspection, audit, trip

**Action**:
A discrete task performed during a visit (e.g., classroom observation, teacher interaction). Has its own lifecycle: `pending` → `in_progress` → `completed`.
_Avoid_: Task, activity, checklist

**Action Type**:
One of seven fixed types: `classroom_observation`, `af_team_interaction`, `individual_af_teacher_interaction`, `principal_interaction`, `group_student_discussion`, `individual_student_discussion`, `school_staff_interaction`.
_Avoid_: Category, kind

**Visit Teacher**:
An active Staff Management teacher seated at a Centre linked to the Visit's School and eligible for teacher-related visit actions.
_Avoid_: LMS teacher permission, pending teacher

**Entry** (Individual Student Interaction):
A single interaction record within an `individual_student_discussion` action. Contains one or more students (all same grade) and one shared set of questions. A solo interaction is an entry with one student; a grouped interaction is an entry with multiple students.
_Avoid_: Group (overloaded — `group` is a DB table and `group_student_discussion` is a different action type)

**Soft Delete**:
Setting `deleted_at` timestamp instead of removing the row. Used for actions and (issue #35) visits.
_Avoid_: Archive, deactivate

**School Visit Summary**:
A manager-facing dashboard for reviewing visits across physical-centre Schools: a School-wise view of each School's Visit Concerns and Visit Highlights (with a per-School page), a filterable Visits list (`/school-visit-summary`), and a per-visit detail view (`/school-visit-summary/[id]`). Distinct from the PM's operational workspace at `/visits/[id]`.
_Avoid_: Visit dashboard, visit report, visit overview

**Remark**:
A freeform text note attached to a question answer within an action's JSONB `data` payload. Used as "visit notes" on the summary detail page.
_Avoid_: Note, comment (these imply a separate entity; remarks live inside action data)

**Visit Concern**:
A durable record of one problem, gap, request or risk needing Avanti's action at a School, distilled from the free text of one or more completed Visits. It keeps its identity as later Visits mention it again, and is either open or resolved.
_Avoid_: Issue, ticket, theme, remark (a Remark is the raw text; a Visit Concern is what it says)

**Visit Highlight**:
A durable record of something going well at a School, distilled from the free text of one or more completed Visits. It has no resolve lifecycle.
_Avoid_: Strength, positive, theme

**Recurring Concern**:
An open Visit Concern mentioned in two or more distinct Visits among those currently in view, so whether a concern recurs depends on the active filters.
_Avoid_: Repeated issue, persistent concern

**Concern Resolution**:
The act of marking a Visit Concern resolved with a required explanation. Resolutions, comments and reopens form the Concern's permanent history; nothing in it is edited or deleted.
_Avoid_: Closing, dismissal, fix

### Roles & Access

**PM (Program Manager)**:
Field staff who conduct school visits. Owns their visits and actions.
_Avoid_: Manager, field officer

**Admin**:
Has scoped read/write access to all visits and may complete any scoped Visit without required Action Types, including a Visit started by a PM. Determined by `role = "admin"`.
_Avoid_: Superuser, root

**Program Admin**:
Has scoped read access to visits and can start and manage their own Visits. Their own Visits have no required Action Types; Visits started by other users remain read-only.
_Avoid_: Viewer, observer

**PMU Manager**:
A member of Avanti's internal PMU team who works with JNV NVS Students across one or more Schools. Determined by `role = "pmu_manager"`.
_Avoid_: NVS PM, Program Manager (for NVS)

**PMU Govt School User**:
An external stakeholder of exactly one JNV NVS School, such as its principal, who signs in with their own Google account. Determined by `role = "pmu_govt_school_user"`.
_Avoid_: Government School (as a role), school login, Passcode user

**Alumni Manager**:
Views and updates the alumni of their assigned Schools, and nothing else: no Students, programs or other features. Alumni are not Students (ADR 0008). Determined by `role = "alumni_manager"`.
_Avoid_: Alumni admin, alumni teacher

**Permission Level**:
Numeric access scope: Level 3 = all schools, Level 2 = region, Level 1 = specific school codes.
_Avoid_: Access tier, role level

### Holistic Mentorship

**Holistic Mentorship**:
The LMS domain for phase-based holistic mentoring covering a Student's academic and non-academic challenges, in which assigned staff prepare from Student Context and Phase Guidance, conduct an offline conversation, and submit Post-Session Notes.
_Avoid_: Academic Mentorship, AI Mentorship, generic Mentorship

**Holistic Mentorship Tab**:
The School page top-level Teacher workspace for Holistic Mentor-Mentee Mapping and Holistic Mentee work.
_Avoid_: Mentorship Tab, Academic Mentorship Tab

**Holistic Mentor**:
A staff User assigned responsibility for one or more Holistic Mentees.
_Avoid_: Academic Mentor, counsellor

**Holistic Mentorship Admin**:
A staff User assigned the dedicated Holistic Mentorship Admin LMS role. This is the User's single LMS role; the role's feature permissions may include Holistic Mentorship and other LMS surfaces.
_Avoid_: Mentor Admin, Centre designation, additive feature-only grant

**Holistic Phase Plan**:
The academic-year version of one Program's full ordered Holistic Phase sequence across Grades 11 and 12.
_Avoid_: Evergreen phase configuration, separate mentorship cycle

**Holistic Phase**:
A stable item in a Holistic Phase Plan, assigned to Grade 11 or Grade 12, given a required short title, and placed in the Program's full phase sequence. Its displayed `Phase N` number is derived from its position among its own Grade's Phases in the sequence (Grade 11: 1 to 3, Grade 12: 4 to 6) rather than stored as identity; an Archived Phase keeps the number of the Phase that replaced it (`Phase N (archived)`), and a Replacement Draft takes the number of the Phase it sits immediately after.
_Avoid_: Session, stored phase number

**Phase in the sequence**:
A Holistic Phase whose state is `locked` or `open`. Archived Phases and Replacement Drafts are not in the sequence.
_Avoid_: Active Phase only, all Phase rows

**Replacement Draft**:
A Phase an Admin is preparing to take the place of a Grade's Active Phase. Only Phase Setup shows it. It has no place in the Plan's sequence yet.
_Avoid_: Unpublished Phase, Locked Phase

**Archived Phase**:
A Phase that was replaced. Hidden from Mentors, read-only for everyone else who could read it, never Active again except through Undo replacement.
_Avoid_: Closed Phase, deleted Phase

**Replace**:
The one atomic action that archives a Grade's Active Phase and opens its Replacement Draft in its place.
_Avoid_: Swap Phase, republish Phase

**Undo replacement**:
The reverse of Replace, allowed only while the new Phase has no Mentor work and no Replacement Draft waits on it, restoring the Archived Phase to Active and returning the new Phase to Replacement Draft.
_Avoid_: Return to Locked, reopen Archived Phase

**Student Context**:
The live preparation content resolved for one Holistic Mentee and Phase from the Student Profile, earlier submitted Post-Session Notes, or Historical Holistic Notes.
_Avoid_: Copied context field, raw questionnaire answers, current Phase Notes

**Phase Guidance**:
The single Mentorship Admin-authored Markdown body attached to a Holistic Phase and shown to Mentors beside Student Context.
_Avoid_: Guidance file, embedded PDF, separate Conversation Guide

**Post-Session Question**:
An ordered free-text prompt configured on one Holistic Phase and answered through Post-Session Notes.
_Avoid_: Quiz Question, questionnaire item, rating field

**Post-Session Notes**:
The single draft-to-submitted answer set authored for one Holistic Mentee and Holistic Phase after the offline mentoring conversation.
_Avoid_: Session log, multiple interaction entries, Follow-up Note, Academic Mentorship feedback

**Follow-up Note**:
An immutable, timestamped answer set recording one extra offline conversation with a Holistic Mentee in a Holistic Phase whose Post-Session Notes are already submitted. A Mentee and Phase may have many.
_Avoid_: Additional Notes, Check-in Notes, extra Post-Session Notes, session log

**Dictation**:
A Holistic Mentor's spoken words turned into English text and added to a Post-Session Notes or Follow-up Note answer they are editing. Speech in any other language is translated in full, never summarised. The audio is not kept.
_Avoid_: Voice note, voice-to-text, speech note, Call Recording

**Dictation Usage Record**:
The content-free record of one Dictation recording passed on for transcription: who dictated, where, for how long, and whether it worked.
_Avoid_: Transcript log, Dictation history, audio log

**Challenge Category**:
One fixed, coded Academic or Non-academic classification of a challenge a Holistic Mentor selects for a Holistic Mentee in Post-Session Notes.
_Avoid_: Tag, challenge tag, issue type

**Challenge Category Heatmap**:
The School by Challenge Category grid showing, for one Program or all Programs, one academic year, one Grade, and one Phase or all Phases, the share of Students whose submitted Post-Session Notes carry each Challenge Category.
_Avoid_: Challenge distribution chart, tag report

**Historical Holistic Notes**:
Prior-year questionnaire answers migrated from the returning-school Sheet for safely matched current Grade 12 Students. They are legacy Student Context, not canonical Post-Session Notes or evidence of a completed Holistic Phase.
_Avoid_: Migrated Post-Session Notes, Phase 4 Notes

**Holistic Student Profile Questionnaire**:
The Grade-specific Quiz Form whose raw responses are source material for the Holistic Student Profile.
_Avoid_: legacy reporting record, Academic profile

**Holistic Mentee**:
A Student assigned to a Holistic Mentor.
_Avoid_: Academic Mentee, learner, advisee

**Holistic Mentor-Mentee Mapping**:
An academic-year assignment connecting one eligible Holistic Mentor to one eligible Holistic Mentee at one launch School and Program, with prior assignments retained as history.
_Avoid_: Academic Mentor-Mentee Mapping, shared mentorship mapping, evergreen assignment

**Unassigned Student**:
A current-year Student who is eligible to be a Holistic Mentee but has no active Holistic Mentor-Mentee Mapping.
_Avoid_: Unmapped Student, Mapping not done, unassigned Mentee

### Blended Learning Mentoring

**Blended Learning Mentoring**:
The LMS domain in which Blended Learning Mentors keep in touch with their assigned STP Voucher and STP Dropper Students, log each contact, and raise concerns to the right person.
_Avoid_: Holistic Mentorship, Academic Mentorship, BLP app, mentor app

**Blended Learning Mentor**:
A staff User with the dedicated Blended Learning Mentor LMS role who is responsible for one or more Blended Learning Mentees.
_Avoid_: Holistic Mentor, Academic Mentor, counsellor, POC

**Blended Learning Admin**:
A staff User who can see every Blended Learning Mentor's Students and every Mentor Flag: either an LMS Admin or a User with the dedicated Blended Learning Admin role. Only Mentors log, upload or manage drafts; an admin never does. An admin who is not read-only manages Resources and Common Action Items.
_Avoid_: Program lead, mentor manager

**Blended Learning Mentee**:
A Student with an active Blended Learning Mentor-Mentee Mapping.
_Avoid_: Holistic Mentee, Academic Mentee, caseload student

**Blended Learning Mentor-Mentee Mapping**:
An academic-year assignment connecting one Blended Learning Mentor to one Student in one Program, maintained through the DB Service import, with ended assignments retained as history.
_Avoid_: Holistic Mentor-Mentee Mapping, POC column, assignment sheet row

**Conversation**:
A saved record of one contact between a Blended Learning Mentor and a Blended Learning Mentee, the parent or sibling, or both, by call or in person, with a summary, Action Items, and notes.
_Avoid_: Session, check-in, call log, Post-Session Notes, Follow-up Note

**Attempt**:
A logged contact that did not connect, with a date and an optional note. It is not a Conversation.
_Avoid_: Missed call, failed Conversation, not-reachable Conversation

**Conversation Draft**:
An unsaved write-up for one Blended Learning Mentee, created when a Mentor uploads a call recording, that becomes a Conversation only when the Mentor reviews and saves it.
_Avoid_: Pending Conversation, auto-saved Conversation

**Call Recording**:
An audio file of a Conversation, uploaded by the Mentor and used to draft the write-up; retained for a limited period and playable only by Blended Learning Admins.
_Avoid_: Voice note, audio attachment

**Transcription Request**:
The queued, running, completed, or failed record the LMS creates after a Call Recording upload, asking etl-next to transcribe it and fill the Conversation Draft. etl-next runs it under a run id derived from the request key, so waking it twice queues one run.
_Avoid_: Regeneration Request, transcription job

**Action Item**:
A follow-up agreed in a Conversation, or pushed from a Common Action Item, owned by the Student, the Mentor, or the Parent, that stays open until a later Conversation marks it done.
_Avoid_: Action (that is a School Visit term), task, to-do

**Common Action Item**:
An Action Item a Blended Learning Admin pushes to a target (every Mentee, one grade, one Mentor's Mentees, or Student IDs the admin pastes). Pushing adds it, then and there, as one open Action Item for each targeted Mentee, tagged "From program"; Mentees mapped later get it only when the admin pushes it again. Editing it changes the still-open ones; removing it deletes them and keeps the done ones.
_Avoid_: template, broadcast, recurring task

**Resource**:
A titled link on the Mentors' Resources tab, in an order the Blended Learning Admins set on the Manage page.
_Avoid_: Mentor Toolkit (one Resource), Profile Doc

**Mentor Flag**:
A concern raised on one Conversation for one Flag Recipient, with an optional comment. A Conversation can carry several.
_Avoid_: Intervention Flag, escalation, needs-intervention

**Flag Recipient**:
The area a Mentor Flag is raised to: Emotional Well-being, Physics Teacher, Chemistry Teacher, or Maths Teacher. It names an area, not a person.
_Avoid_: Assignee, named teacher

**Last Contact**:
The date of a Blended Learning Mentee's most recent Conversation. Attempts do not count.
_Avoid_: Last call, last attempt

**Talk to First**:
The group of Blended Learning Mentees whose most recent logged entry is an Attempt, who have no Conversation, or whose Last Contact was 30 or more days ago.
_Avoid_: Priority list, overdue students, at-risk students

**Profile Doc**:
The Google Doc kept for each Blended Learning Mentee before the app, holding their intake interview, parent notes, documents, and past check-ins. The app links to it and does not copy it.
_Avoid_: Student Profile, Holistic Student Profile

**Screener Link**:
The per-Student link from the Profile Dashboard Sheet's Screener Form column, shown to whoever handles a Mentor Flag.
_Avoid_: Screener Form (as a Quiz Form), Holistic Student Profile Questionnaire

### AI Test Insights

**AI Test Insights**:
The LMS domain in which a Teacher at a physical centre opens any Student of their School, gets an AI-written reading of the tests the Teacher selects, holds an offline conversation with the Student, and records it. No Student is assigned to a Teacher.
_Avoid_: Academic Mentorship, Test-Based Mentorship, AI Mentorship, Mentorship Dashboard

**AI Test Insights Tab**:
The School and Centre page tab that lists the JEE Students of a physical-centre Program for AI Test Insights.
_Avoid_: Mentorship Dashboard, Academic Mentorship Tab, Mentees list

**Test Insight**:
One AI-written document about one Student, generated from the tests a Teacher selected and the Student's earlier Session Notes. It is labelled "AI Summary" on screen.
_Avoid_: Report, mentorship summary, Student Profile, Student Report

**Insight Request**:
One Teacher's ask for a Test Insight for one Student and one chosen set of tests. It carries the progress of that run until the Test Insight is ready or the run has failed.
_Avoid_: Agentic Session, job, regeneration request

**Insight Session**:
One offline mentoring conversation between a Teacher and a Student about test performance, recorded as one submitted set of Session Notes.
_Avoid_: Mentorship session, Holistic Phase, Conversation, Quiz Session

**Session Notes**:
The draft-to-submitted record of one Insight Session, written by the Teacher who held it: Areas of concern, Immediate actions, and optional Other notes.
_Avoid_: Post-Session Notes, Teacher Feedback, Follow-up Note, mentor notes

### Environments

**Production**:
The live environment (`lms.avantifellows.org` and `db.avantifellows.org`) that runs the `release` branch of the LMS and the DB Service, deployed when `main` is merged into `release`.
_Avoid_: `main` (as the production branch)

**Staging**:
The shared pre-production environment that runs `main` of the LMS and the DB Service on `staging_af_db`, and that other Avanti services depend on (quiz, portal, ETLs).
_Avoid_: Preview, Staging Slot

**Staging Slot**:
One of a fixed set of named test environments deployed manually via GitHub Actions — either an LMS slot (Amplify branch `slot-1`..`slot-3`, which points at Staging by default or a DB slot) or a DB slot (`slot-1-db` / `slot-2-db`, picked in the workflows as `db-slot-1` / `db-slot-2`; a small Fargate Spot DB Service with its own `staging_slot_N` database on the existing staging database server).
_Avoid_: Preview, PR environment, sandbox

**Slot Reset**:
Replacing a DB slot's database (`staging_slot_N`) with a fresh copy of `staging_af_db` inside AWS (excluding `oban_jobs`, `oban_peers`, and `imports` data, draining the slot service, and swapping the fresh copy in); runs by default on every DB slot deploy unless skipped with `keep_data`.
_Avoid_: Slot refresh, wipe

## Relationships

- A **School** has many **Students** (via `group` → `group_user`)
- The active **Registration Mode** applies to every new JNV NVS Student created through Add Student or Bulk Upload; a School user does not select it
- A **Phone Registration Mode** Student uses the normalized parent phone number as the Student ID in the `EnableStudents` auth group and continues to authenticate with Student ID plus Date of Birth
- Portal authentication resolves a **Phone Registration Mode** Student inside the selected auth group before checking Student ID and Date of Birth
- A **Phone Registration Mode** Student is identified from JNV NVS membership, `EnableStudents` membership, and equality between Student ID and normalized parent phone; the Student does not store a separate Registration Mode value
- Two Students cannot share one phone-based Student ID inside `EnableStudents`; the second Student must use another parent or guardian phone
- A scoped Admin, Program Manager, Program Admin, PMU Manager, or PMU Govt School User can correct the parent phone for a **Phone Registration Mode** Student; the contact phone and Student ID change together and the old and new values are audited
- Until the generic DB Service student-update import is made auth-group-aware, phone correction for a **Phone Registration Mode** Student is supported only through LMS
- Adding PEN, Grade 10 Roll Number, and Annual Family Income after HQ approval does not replace a **Phone Registration Mode** Student's phone-based Student ID
- HQ has approved Annual Family Income only (issue #645): it is collected for every JNV NVS Student, including **Phone Registration Mode** Students, and is one of the **Required Details**. PEN and Grade 10 Roll Number are still not collected for **Phone Registration Mode** Students
- After HQ approves them, a blank PEN or Grade 10 Roll Number can be filled once for an eligible NVS Student and then locks again; at least one of the two identifiers is required
- A JNV NVS Student's **CWSN** and Category change together: Yes adds the `PWD-` prefix to the Category, No removes it, and the rest of the Category is kept. When both are blank, **CWSN** is answered first
- A stored `PWD-` Category does not answer **CWSN**: a Student with a `PWD-` Category and blank **CWSN** is missing **CWSN** until a School user answers it
- A filled **Required Detail** can be changed but not emptied
- **Required Details** are counted for active Students when the JNV NVS **Program** is selected, whatever the user's role; physical-centre data completeness is unchanged
- Add Student requires every **Required Detail**; Bulk Upload does not yet (follow-up to issue #645)
- A repeated phone in one Bulk Upload rejects every affected row, including the first; an existing match never overwrites or transfers a Student
- A **School** has many **Batches**
- A **School** can have many **Centres**
- A **Centre** can be linked to one **School**, but not every **Centre** is school-linked
- **Centre** links to **School** through `school.id`; school code and UDISE code are display/search identifiers, not the Centre relationship key
- A **Centre** name is not globally unique; the same School can have separate billing/funder centres for different operational setups
- In v1, **Centre** rows do not have a uniqueness constraint beyond their primary key
- In v1, **Centre** schema stores `name`, nullable `school_id`, nullable `type_code`, nullable `category_code`, nullable `sub_category_code`, `is_physical`, `is_active`, and normal timestamps; Grade-specific Exam Tracks live in `centre_exam_tracks`
- In v1, **Centre** classification fields are current-state fields on the Centre itself, not separate academic-year history records
- In v1, **Centre** rows use normal inserted/updated timestamps without a dedicated audit actor or changelog model
- In v1, **Centre** type, category, and sub-category can be null so incomplete source rows can be imported and cleaned later
- Issue #252 replaces the legacy centre-level **Centre Stream** classification with grade-specific **Centre Exam Tracks**
- A **Centre** can have multiple **Centre Exam Tracks** for one Grade
- A **Centre** and Grade can have no **Centre Exam Tracks** assigned
- In issue #252, **Centre Exam Tracks** are current Centre-and-Grade mappings and are not scoped by Academic Year; revisit this assumption only when mappings need to change between years
- Curriculum resolves one active physical **Centre** from the selected School and Program, then loads **Centre Exam Tracks** for that Centre and Grade
- Curriculum fails closed when School and Program resolve to zero or multiple active physical **Centres**
- When a Centre and Grade have no **Centre Exam Tracks**, Curriculum shows the missing configuration and blocks new LMS Curriculum Logs without falling back to other Exam Tracks
- **Centre Exam Tracks** are the only source of Exam Track availability in Curriculum; Curriculum does not keep a separate approved-track list
- A mapped **Centre Exam Track** without LMS Chapter Exam Config is visible in Curriculum but unavailable for logging until configuration exists
- Removing a **Centre Exam Track** blocks new logs and removes that track from the current **Curriculum Summary**, while existing logs remain stored for audit
- Initial **Centre Exam Track** mappings are entered by Admins from the reviewed mapping Sheet through Centre Management; there is no live Sheet sync or one-off importer
- Admins do not infer mappings from legacy centre-wide stream values; the legacy Centre Stream field is removed during cutover
- Issue #252 is activated only after Admins enter the reviewed Grade 11/12 mappings during a planned configuration window and verify them in Centre Management
- In v1, **Centre** configurable fields store stable option codes on the Centre row; display labels and ordering come from centre option configuration
- In v1, **Centre** administration includes both a spreadsheet-like Centre grid and a Centre option configuration surface for editing option labels, option active state, and ordering
- Issue #252 replaces the Centre grid's Centre Stream column with Grade 11 Exam Tracks and Grade 12 Exam Tracks multi-select columns using the five fixed Exam Track choices
- Centre Admins assign the five fixed **Exam Track** choices but cannot create additional Track types; adding a Track requires coordinated Curriculum and CMS support
- In v1, **Centre** administration can create and edit Centre name, linked School, type, category, sub-category, Grade 11/12 Exam Tracks, physical status, and active status
- In v1, **Centre** administration displays linked School metadata such as school name, code, UDISE, region, state, and district as read-only values derived from School
- In v1, unlinked **Centres** do not store centre-level location fields; location columns remain blank until the Centre is linked to a School or a later feature adds centre-level location
- In v1, Centre option code validity is enforced by AF LMS APIs and import scripts rather than foreign keys from Centre rows to option rows
- In v1, **Centre** administration is global admin-only reference-data management; it is not scoped by region, school, or Program Admin permissions
- In v1, AF LMS exposes Centre APIs only under admin routes for Centre grid management and Centre option configuration
- In v1, Centre option codes are immutable after creation; admins can edit labels, ordering, and active state without rewriting Centre rows
- In v1, creating a Centre option uses a suggested code derived from the label, but the Admin confirms the code before save; after creation the code is read-only
- In v1, **Centres** are deactivated with `is_active = false`; the admin UI does not hard-delete Centre rows
- In v1, Centre options are deactivated with `is_active = false`; the admin UI does not hard-delete option rows because Centre rows may still reference their codes
- In v1, inactive Centre options remain displayable on existing Centre rows but are not offered for new selections
- In v1, Centre option sets are fixed to type, category, and sub-category; Exam Tracks use the shared fixed vocabulary instead of configurable Centre options
- In v1, admins cannot create or delete Centre option sets; option set editing, if exposed, is limited to display label and ordering
- In v1, Centre option configuration is stored in `centre_option_sets` and `centre_options`; option sets define fixed fields, while options define stable codes, labels, ordering, and active state
- Centre schema changes are introduced through db-service migrations, while AF LMS owns the data scripts for seeding Centre options and importing the initial Centre CSV data
- AF LMS Centre data scripts are split into two scripts: one seeds fixed option sets and initial options, and another performs the deterministic insert-only Centre row import with a required dry-run mode
- The AF LMS Centre option seed script is rerunnable and may create or update seed-managed option labels/order, but it does not delete options or overwrite unrelated admin-created options
- The initial Centre import is a one-time bootstrap; if it fails, the intended recovery is to clear the new Centre tables and rerun rather than upserting into partially imported data
- The initial Centre import includes all rows from the source `centres.csv`; non-physical, unlinked, or special rows are imported and can be cleaned up later through admin workflows
- The initial Centre import requires a checked-in mapping file with one row per source Centre and explicit school-link status; unresolved or ambiguous mappings block apply mode
- Yearly planning fields such as `plan_status_2627` are out of scope for Centre v1
- Centre v1 should be delivered in slices: db-service schema, AF LMS option seed script, AF LMS Centre import script, admin Centre APIs, Centre grid UI, and Centre option config UI
- A **School** has many **LMS Curriculum Logs**, each scoped to exactly one **Program**, Grade, Subject, and **Exam Track**
- A regular teaching **LMS Curriculum Log** has duration and one or more covered topics
- A **Class Cancellation Log** has a date and one Chapter but no topics or duration; it appears in log history but contributes no teaching time or curriculum progress
- At most one active **Class Cancellation Log** exists for each School, Program, Grade, Subject, Exam Track, Chapter, and date
- A **Doubt Solving Log** has a date, chapter, and duration but no covered topics; it appears in log history but contributes no Actual Hours, topic coverage, or curriculum progress
- **Class Cancellation Logs** and **Doubt Solving Logs** use the same edit and soft-delete lifecycle as regular teaching LMS Curriculum Logs
- The Curriculum Add Log flow selects Regular Class, Class Cancelled, or Doubt Solving in one modal and shows only the fields required by that type
- An existing **LMS Curriculum Log** cannot change its log type; correcting the type requires soft-deleting the entry and creating another
- A **Doubt Solving Log** can select one in-syllabus Chapter from LMS Chapter Exam Config for its Exam Track, Grade, and Subject, but cannot use free text or an out-of-syllabus Chapter
- Curriculum shows all three LMS Curriculum Log types in one chronological history with a clear type label and only the details relevant to that type; issue #252 adds no history type filter
- Regular Class, **Class Cancellation Log**, and **Doubt Solving Log** dates can be today or in the past, but not in the future
- All three LMS Curriculum Log types reuse the existing Curriculum permission: Teacher, Program Admin, and Admin can edit, while Program Manager can view
- **Chapter Completion** is stored independently from **LMS Curriculum Logs**
- **Curriculum Progress** combines covered topics and teaching time from **LMS Curriculum Logs** with stored **Chapter Completion**
- Issue #417 replaces the School-Program-Grade-Subject-Exam Track table with one **Curriculum Summary** row per **Summary Class**, showing per-subject **Chapters Behind**, **PCM Behind** and **PCB Behind** against the assigned **Curriculum Plan**, and overdue **Chapter Tests** under each subject (decision Q25: under the subjects only, not under **PCM Behind** / **PCB Behind**)
- A JEE Main or JEE Advanced **Summary Class** shows **PCM Behind** only, a NEET class **PCB Behind** only, and a shared JEE Main or JEE Advanced and NEET class both
- **PCM Behind** and **PCB Behind** show done/due like the subject pills: how many of the group's Chapters due by the as-of date are done
- **Curriculum Summary** lists the classes worst first by the larger of **PCM Behind** and **PCB Behind**, then by overdue **Chapter Tests**; it has no header totals
- **Curriculum Summary** filters by Program, Region and Centre, in that order: each offers only what is in scope for the Grade and the filters before it, and Centres are picked by name rather than by School name; Only behind then keeps only classes behind in **PCM Behind** or **PCB Behind**
- A **Summary Class** counts **LMS Curriculum Logs** and **Chapter Completion** from every Exam Track in the class; teachers still log and complete Chapters under one Exam Track (ADR 0008)
- JEE Main and JEE Advanced are never one **Summary Class**; a Centre and Grade mapped to both, with or without NEET, is a Centre Management setup problem
- One **Curriculum Plan** applies to a Centre and Grade for an academic year, whatever Exam Tracks it runs; G11 and G12 at one Centre have separate plans
- A **Curriculum Plan** may serve JEE Main, JEE Advanced, NEET and CET, never Math Foundation; CET's in-syllabus Chapters join the plan once configured, but the **Curriculum Summary** and chapter timeline still ignore CET for progress and show it as not covered (CET with other Exam Tracks is a later curriculum-owner decision)
- A Chapter is due when its **Chapter Due Date** is on or before the as-of date, and done when it has **Chapter Completion** under any Exam Track of the **Summary Class** dated in the plan's academic year on or before the as-of date
- A **Curriculum Plan** is Draft, Active, or Closed; only Active and Closed plans drive the **Curriculum Summary**, and a plan is Closed once the as-of date passes its **Plan Closure Date**
- **Chapter Test Status** comes from existing chapter-test quiz sessions; teachers do not record it
- At a past as-of date, a **Chapter Test** session created after that date does not count
- Clearing clashing Chapter dates on a **Curriculum Plan** may, with the Admin's explicit consent, clear dates on Chapters hidden from the plan (out of the syllabus or its served Exam Tracks); such a Chapter returns undated if re-added
- Clicking a **Curriculum Summary** row opens the Centre's chapter timeline, which carries teaching hours against the **Primary Exam Track**'s prescribed time, Class Cancellation Count, and Doubt Solving Hours per Chapter
- The chapter timeline's header shows a syllabus status per subject group the class takes (decision Q24): the same **PCM Behind** / **PCB Behind** as the class's **Curriculum Summary** row with its done/due, plus how many of the group's Chapters in the syllabus are done; without an Active **Curriculum Plan** only the syllabus count shows
- Class Cancellation Count includes active Class Cancellation Logs, while Doubt Solving Hours sum active Doubt Solving Log duration without changing Actual Hours or Curriculum Progress
- **Curriculum Summary** uses **Chapter Completion** as its source for chapter completion state
- Only **Admins** create, edit, and assign **Curriculum Plans**; the curriculum team works through Admin accounts
- **Curriculum Summary** is the entry point to **Curriculum Config Management** for eligible **Admins**
- In v1, **Curriculum Config Management** is exposed at `/curriculum-summary/config` with the page title `Curriculum Config`
- A chapter has one **LMS Chapter Exam Config** per configured exam track
- Curriculum rejects Biology for JEE Main or JEE Advanced and Maths for NEET even if an invalid LMS Chapter Exam Config exists; Curriculum Config Management prevents creating those invalid pairs
- **LMS Chapter Exam Config** is global per chapter and exam track, not scoped to a school or program
- **Curriculum Config Management** changes global **LMS Chapter Exam Config** values and is restricted to **Admins**
- In v1, **Curriculum Config Management** edits the live **LMS Chapter Exam Config** rows directly rather than using draft or versioned configs
- In v1, existing **LMS Chapter Exam Config** rows can change syllabus inclusion, prescribed lecture time, and coverage order, but not chapter or exam-track identity
- Adding a new **LMS Chapter Exam Config** row is the controlled path for introducing a new chapter and exam-track pair
- In an add-config flow, grade and subject help admins find the correct chapter; the saved config identity remains chapter and exam track
- In v1, **Curriculum Config Management** does not delete config rows; removing a chapter from syllabus sets it out of syllabus with zero prescribed lecture time after admin confirmation
- In v1, **Curriculum Config Management** supports exporting config rows for review or backup, but not bulk CSV import
- **Curriculum Config Management** changes do not mutate existing **LMS Curriculum Logs** or **Chapter Completion** records
- Before saving a live **Curriculum Config Management** change, admins should see lightweight impact counts rather than a full per-school simulation
- **Curriculum Config Management** may warn about duplicate coverage order values, but duplicate coverage order remains valid in v1
- In-syllabus **LMS Chapter Exam Config** rows may have zero prescribed lecture time; out-of-syllabus rows must have zero prescribed lecture time
- **Curriculum Config Management** is global and is filtered by curriculum structure, not by school or program
- **Curriculum Config Management** uses filters for Exam Track, grade, subject, chapter search, and syllabus status rather than Exam Track tabs
- **Curriculum Config Management** loads data by default, focused on JEE Main in-syllabus rows with grade and subject set to all
- **Curriculum Config Management** edits happen in a modal or side panel, not by inline table editing
- The db-service LMS Chapter Exam Config loader is a one-time bootstrap path; after **Curriculum Config Management** ships, the live config table is maintained through the admin UI
- **Curriculum Config Management** does not reset, reload, or bulk replace config from source CSVs or embedded loader data in v1
- In v1, users select the **Exam Track** explicitly in Curriculum instead of deriving it from teacher, school, or program
- In Curriculum, **Exam Track** is selected before grade and subject; available subjects are filtered by the selected **Exam Track**
- Curriculum chapter order follows **LMS Chapter Exam Config** coverage order before falling back to chapter code
- Deleting an **LMS Curriculum Log** means soft deletion, so covered-topic and teaching-time progress ignores it without losing audit history
- Academic Mentorship (Academic Mentor-Mentee Mapping) was removed from LMS in #552: dormant since PR #251 with 0 production rows, its idea replaced by AI Test Insights; DB Service drops the `academic_mentorship_mentor_mentee_mappings` table afterwards, once the removal is live in production
- The School page exposes a top-level **Holistic Mentorship Tab**; it is not nested under a generic Mentorship Tab
- **Holistic Mentorship** is an independent domain; a Holistic Mentor-Mentee Mapping does not imply assignment in any other mentoring domain
- **Holistic Mentorship** uses the canonical LMS Student, User, School, and Program identities
- The confirmed 2026 **Holistic Student Profile Questionnaires** are Grade 11 AF Session `EnableStudents_6a44a83d1184e717b920c499` / Quiz Form `6a44a83d1184e717b920c499` and Grade 12 AF Session `EnableStudents_6a4deca8e030ebe34669fb0f` / Quiz Form `6a4deca8e030ebe34669fb0f`; the separate Grade 11 and Grade 12 Student Mentoring Baseline forms are not Profile inputs
- Quiz MongoDB is the operational questionnaire source and the current BigQuery form-response tables are its derived projection; the v1 `etl-next` operator flow consumes that projection and publishes generated Profiles to Main Postgres through `db-service`, while `reporting` has no Holistic Mentorship production role
- For inspected 2026 production responses, Quiz `user_id` equals canonical `user.id` as a string; resolve it through `student.user_id`, require exactly one match, and reference canonical `student.id` from Holistic Mentorship records rather than joining to business `student.student_id`
- Legacy Student Profile data may use a different identifier contract, so historical migration must map its source identifiers explicitly and must not silently fall back from canonical User ID to business Student ID
- V1 Student Profile generation sends every answered questionnaire Question and its human-readable answer to the approved OpenRouter model, regardless of Quiz priority, but excludes the Student's name, User ID, Student ID, School, and other direct LMS identifiers from the external payload
- V1 does not expose raw **Holistic Student Profile Questionnaire** answers in LMS; Mentors and Mentorship Admins see the generated Student Profile summary, while technical investigation uses the protected source system
- V1 Student Profile OpenRouter requests prefer Zero Data Retention; if ZDR routing is unavailable they may fall back only with provider data collection denied and OpenRouter prompt/response logging disabled. **Dictation** translation requests use zero-retention routing only, with no fallback
- External processing of Holistic Mentorship content is limited to three cases: **Holistic Student Profile Questionnaire** answers sent to OpenRouter for Student Profile generation; **Dictation** audio sent to ElevenLabs for speech-to-text; and the text of a **Dictation** recording that is not already English sent to OpenRouter, and on to the model host, for translation into English (ADR 0013). Saved Post-Session Notes and Follow-up Note text, Phase Guidance, Mentor-Mentee Mappings, School data, and other LMS records are not sent to any external AI service
- **Dictation** audio, transcripts and translations are not stored by LMS. Audio goes only to ElevenLabs; ElevenLabs zero retention is not in place at launch and is switched on once the account supports it, so until then the provider's standard retention applies to that audio. Dictation text sent for translation may describe Students, who are minors
- V1 Holistic Mentorship storage keeps the generated Student Profile summary and its provenance but does not duplicate the raw questionnaire answers held by the existing Quiz and BigQuery source path
- Student Profile summaries and Post-Session Notes remain as historical records after a Student exits a School or Program or an academic year ends; former actors lose access through normal scope rules, while authorized Admin access remains
- No LMS role may permanently erase a Student's Holistic Mentorship content; the former LMS privacy-erasure endpoint and action are disabled, and any source-system privacy request is coordinated outside LMS
- Existing Holistic deletion tombstones remain immutable and continue to block Profile generation or regeneration, Post-Session answer writes, and Historical answer imports so retries or in-flight work cannot restore content that was already erased
- V1 does not create a per-read audit trail for Student Profile summaries or Post-Session Notes; it records actor and time for important Holistic mutations without copying sensitive content into audit records
- A generated Student Profile summary is never edited directly; v1 has no Mentor flagging flow, a **Holistic Mentorship Admin** or **Admin** may request regeneration only for a missing or failed Profile, and incorrect source answers must be corrected through the source-data process first
- A Student has one logical **Holistic Student Profile** for their Holistic journey, tied to the configured Profile Form and AF Session projection; v1 does not retain the exact per-user Quiz attempt ID. The Profile is available as context at the Student's first real Phase subject to the context-resolution rules, and a Grade 11 entrant keeps that Profile when moving to Grade 12 while the Grade 12 Profile Form is used only for a Student first entering Holistic Mentorship in Grade 12
- A Student's Profile context remains attached to the earliest ordered Phase in the sequence assigned to their Holistic entry Grade; joining or first Mapping later in that Grade does not move the Profile to the current Active Phase, and the Mentor may open the earlier Skipped Phase to read it. If an Archived Phase was the entry Grade's first Phase, non-Teacher viewers still see the Student Profile on that Archived tab without the Regenerate control
- A later Grade 12 Profile Form response never creates or replaces a second logical Profile for a Student who already has a Grade 11 Profile
- Profile-based Student Context is live: it always renders the output selected by the current Active prompt/model configuration, including after regeneration or an Active configuration change, without storing a Phase snapshot
- Profile-based Student Context shows each ordered Question Set title with its Active generated summary, including the fixed `No response available` state where applicable; it never shows raw questionnaire answers
- Student Context identifies its resolved source in the Mentor UI as `Student Profile`, `From Phase N - <Phase title>`, or `Historical notes`
- Student Context is system-resolved and read-only; Mentors and Admins cannot select, replace, or manually author its source, and v1 has no first-Phase or School override control
- The generation flow processes any real Student in the Holistic Program allowlist who submitted either configured Profile Form without requiring a Mentor-Mentee Mapping; test, unmatched, ambiguous, and out-of-scope identities are excluded before AI processing and reported with a safe reason
- The current BigQuery projection's selected per-Student response set is authoritative in v1; Profile generation does not distinguish or merge underlying Quiz attempts
- A **Holistic Student Profile** contains one stored summary per ordered Quiz `question_set`; a Question's priority does not affect inclusion, and a Question Set with no answered Questions gets the fixed `No response available` state without an AI call
- Summary length, tone, and content instructions belong to the versioned prompt rather than hard-coded LMS rules; the application validates only the complete structured Question Set output
- A Profile version becomes readable only after every non-empty Question Set summary succeeds; partial theme output is never published
- Once a configured Profile Form has responses, its schema is frozen; later questionnaire changes require a new Quiz ID, and an unexpected schema-fingerprint change stops processing rather than reinterpreting existing answers
- V1 Profile generation is an operator-run background flow rather than an LMS page request or automatic schedule
- A normal generation run is idempotent: the same Student, source-answer fingerprint, prompt version, and model produces no duplicate Profile output, while changed answers or an explicit force-regeneration atomically replace the output for that same prompt/model version
- Each immutable **Student Profile Prompt Version** retains its exact prompt template and hash; generated output is stored by Student, Prompt Version, and exact OpenRouter model ID, and a model change creates a separate retained output even when the prompt is unchanged
- Rerunning one Prompt Version may replace that version's output, but a new Prompt Version or model preserves the older generated text so the team can compare results across generation configurations
- One Prompt Version and model configuration is explicitly Active for Mentor-facing Profile display; activation has no global completion gate, older outputs are not shown to Mentors, and v1 has no LMS prompt-version comparison screen
- Generation provenance stores the canonical Student reference, source Form and AF Session IDs, BigQuery `inserted_at_timestamp` as warehouse load time, answer fingerprint, questionnaire schema hash, Prompt Version and hash, model ID, generation status and timestamps, and actor or run reason without storing raw answers or the rendered prompt
- A failed generation never erases a successful output and is retried on a later operator run; when no successful output exists for the Active configuration, LMS shows Profile unavailable without blocking Mapping, Phase access, or Post-Session Notes
- V1 has no flagged-Profile state in the Mentor experience; an existing successful Profile remains visible until a successful Admin-requested regeneration replaces it, and generated text remains non-editable. Regeneration status and safe failure reasons appear with the Profile in the first-Phase Student Context for both Mentors and Admins; only Admins can request regeneration, and pending requests refresh automatically
- The Holistic Mentorship runtime allowlist contains canonical Main DB Program IDs `1` (`JNV CoE`), `74` (`Punjab CoE`), `94` (`Punjab Nodal`), `78` (`EMRS CoE`), `88` (`Uttarakhand CoE`), and `99` (`Maharashtra Coaching Test Prep`) and covers every School in those Programs; it does not hard-code School IDs or counts
- Each Program has one **Holistic Phase Plan** per academic year; when creating a new Plan, an Admin can start blank or, when a prior-year Plan exists, copy only its Phases in the sequence (skipping Archived Phases and Replacement Drafts) — Grade, title, order renumbered from 1, Guidance, and Questions — into new Locked Phase records with none Active and empty `replaces_phase_id`, while student work and Phase state are never copied and the prior Plan's definition and state stay read-only
- The **Holistic Mentorship Admin** and **Admin** Academic Year selector always includes the current year and includes an earlier year only when that Program has a Phase Plan or Mentor-Mentee Mapping data for it; Program Manager and Program Admin year options apply the same rule inside their resolved School and Program scope
- Each **Holistic Phase** keeps a stable internal identity and required short title; LMS derives its displayed `Phase N` number per Grade from its position among its own Grade's Phases in the sequence in Plan order (Grade 11: 1 to 3, Grade 12: 4 to 6): an in-sequence or Archived Phase takes `before + 1` (plus 3 for Grade 12) and a Replacement Draft takes `before` (the Phase it sits immediately after), where `before` counts earlier in-sequence Phases of the same Grade. An Archived Phase is printed as `Phase N (archived)`. Every screen, export, and query takes the number from `src/lib/holistic-phase-number.ts`
- A Grade holds at most three **Holistic Phases** in the sequence in a Plan (Archived Phases and Replacement Drafts do not count toward the limit): adding a fourth, changing a Phase's Grade into a Grade that already has three in the sequence, or copying a prior-year Plan that holds more than three in the sequence in a Grade is refused, so Grade 12's numbers never collide with Grade 11's
- No change to another Phase renumbers an opened or used **Holistic Phase**: changing an earlier Phase's Grade is refused when it would renumber a later Phase that has been opened or used, and this rule never refuses the last Phase in a Plan. A Phase whose own Grade changes (possible until Notes exist, and only while the Phase is Locked) takes a number in its new Grade. An allowed Grade change marks the later Phases it renumbers as changed, so an Admin whose screen still shows the old number is told "Phase changed", and records each of them as reordered in the Phase configuration audit
- Phase Setup lists each Grade's Phases in the sequence (Grade 11 then Grade 12), shows any waiting Replacement Draft directly beneath its target marked not visible to Mentors, and lists Archived Phases per Grade under an Archived heading with who archived them and when. Move up and Move down swap a Phase with its neighbour in the same Grade among Phases in the sequence; the server refuses any reorder that includes an Archived Phase or Replacement Draft or moves a Phase onto a position of the other Grade, and Archived Phases and Replacement Drafts keep their positions
- Opening a **Holistic Phase** makes it the Active Phase for the selected Program, academic year, and Grade, and closes that Grade's earlier Open Phases: a Closed Phase stays readable, but Mentors can no longer add or change Post-Session Notes or Follow-up Notes in it. Each Grade has at most one Phase that takes writes, and one Grade's Phases never close another Grade's
- A Program, academic year, and Grade has no Active Phase before any Phase is Open; afterward, Active is derived as the latest ordered `open` Phase, with no separate Make Active control. Stored Phase states are `locked`, `open`, `replacement_draft`, and `archived`, with nullable `replaces_phase_id` pointing from a replacement to the Phase it replaces. Closed is derived rather than stored: an `open` Phase that is not its Grade's Active Phase is Closed
- A **Holistic Mentorship Admin** may skip ahead and open a later Locked Phase, but cannot open a Phase ordered before one that is already Open for the same Grade, because it would be Closed the moment it opened; LMS rejects that with a message naming the later Phase
- Returning a regular Active Phase to Locked before Mentor work exists automatically makes the latest remaining `open` Phase for that Grade Active and writable again; if none remains Open, the Grade has no Active Phase. A live replacement Phase (`replaces_phase_id` set) has no Return to Locked and cannot change Grade; **Undo replacement** is the only way back, allowed only while the new Phase has no Mentor work and no Replacement Draft waits on it, erasing the replacement from Phase state history, restoring the Archived Phase to Active, and returning the new Phase to an ordinary deletable `replacement_draft`. A regular Open Phase with a waiting Replacement Draft cannot Return to Locked or change Grade until the draft is deleted (and must still Return to Locked before changing Grade)
- A **Holistic Mentorship Admin** or **Admin** may move a regular Open Phase back to Locked only while no Mentor has saved a draft or submitted Post-Session Notes for it and no Replacement Draft waits on it; after student work exists, the Phase stays Open and becomes Closed when a later Phase opens, or Archived when replaced in two steps: saving a hidden **Replacement Draft** at the position immediately after the Active Phase (without bumping other Phases' revisions), then running **Replace** (which atomically archives the Active Phase and opens its ready draft)
- Only the current Academic Year's Phase Plan has Active Phases. In a past year's Plan every opened Phase is Closed, and every Archived Phase remains Archived, whichever Academic Year a screen or request names: the Mentor write check, the Mentor and Admin Student views, Students & Progress and Phase Setup all compare the Plan's year with the current Academic Year, never with the requested one
- An Open **Holistic Phase** keeps its Grade: LMS refuses a Grade change while the Phase is Open (it would close or reopen other Phases without the open-order check or the confirmation), and the Admin returns it to Locked first
- A Mentor whose Notes form was already open when its Phase closed is told so beside the form: saving stops, what they typed stays on screen read-only so they can copy it, and they can leave the page. The rest of the page refreshes by itself to show the Phase as Closed, the typed text survives that refresh even if an Admin had also edited the Phase's Questions, and text the server never accepted is not shown as Completed or Submitted. A Follow-up Note being written at that moment gets the same treatment in its pop-up. A **Dictation** recording refused because the Phase closed does the same, and a frozen form drops its Dictation: a recording in progress stops without being sent, and words still being transcribed are not added. When a Phase is **replaced** while a Mentor is writing in Post-Session Notes, a Follow-up Note pop-up, or Dictation, the form freezes with the replaced message, keeps the typed text read-only, drops Dictation without counting usage, links to the current Phase (`currentPhaseId`), freezes both Notes and Follow-up sections together, and does **not** refresh the page (refreshes wait until both sections are clean, and never run after a replaced refusal; the frozen notice's own link to the current Phase leaves without prompting, while Back, Phase tabs, and closing the tab still ask when unsaved text is on screen)
- When a **Holistic Mentorship Admin** confirms opening a Phase, LMS checks that the Phase about to close is still the one the confirmation named. If another Admin opened or locked a Phase of that Grade in between, nothing is opened, the screen shows the Plan as it is now (keeping any unsaved edits the Admin had made to that Phase), and the Admin is asked again
- Before a **Holistic Mentorship Admin** opens a Phase that will close another, the confirmation names the Phase that closes and counts that Grade's currently assigned Mentees who have no submitted Notes in it, and how many of those hold an unsubmitted draft; the count uses the same Mentee set as the Mentor write check. Before confirming **Replace**, the confirmation names the Program, the archiving Phase's number and title, and counts all submitted Notes, unsubmitted drafts with content, and Follow-up Notes on that Phase
- The Active-Phase rule is enforced in the write path, not only in the screens: every Mentor write (Notes draft, Submit, Edit notes, Follow-up Note, Dictation) checks that its Phase is the Grade's Active Phase inside the write's own transaction, after taking a shared lock on the Plan row that every Phase state change locks, so a write that races an Admin opening, replacing, or undoing a Phase is refused; writes to any Replacement Draft return 404
- Students & Progress and its CSV describe a Phase's availability as `active`, `closed`, `locked`, or `archived` (with `archived` taking precedence over past-year `closed`, and Archived Phases printed as `Phase N (archived)` in the Phase filter, Phase cell, and CSV); Replacement Drafts never appear and a draft `phase_id` is treated as unknown
- A **Holistic Mentorship Admin** or **Admin** may permanently delete only a never-opened, unused Locked Phase or a Replacement Draft (including after Undo replacement, which erases the replacement from Phase state history); once an in-sequence Phase has been opened or used (including an Archived Phase), it and its history are retained, and archiving happens only together with opening a replacement
- A **Holistic Mentorship Admin** may reorder or insert Phases only among Locked future Phases in the sequence that have never had Mentor work; once a Phase has been opened or used, its position in the Plan is fixed, although Admins may still skip ahead and open a later Locked Phase
- A **Holistic Phase** does not store an Admin-controlled first-Phase flag; LMS derives the first Phase as the earliest ordered Phase in the sequence assigned to each Grade, while per-Student context source and fallback rules are decided separately
- A **Holistic Phase** has one Open/Active state per Program, academic year, and Grade that applies to every School in that Program; v1 has no School-specific Phase state
- A **Holistic Phase** cannot be opened or made live via Replace until it has a Grade, required short title, valid Phase Guidance, and at least one valid Post-Session Question; the Guidance and Notes lifecycles define their detailed validation
- In v1, the first successful Post-Session Notes autosave containing a non-empty answer marks a **Holistic Phase** as started and freezes its Grade, title, sequence position, Phase Guidance, and Post-Session Questions; started Phases stay Open, while Active continues to follow the latest ordered Open Phase
- V1 Phase opening, return-to-Locked, Replace, and Undo replacement changes are immediate manual Admin actions with confirmation and actor/time audit; the authenticated email is the required actor snapshot and the canonical User ID is optional because LMS access may be permission-only; scheduled Phase opening or go-live is out of scope
- A Mentee's Phase UI combines independent dimensions: whether the Phase applies to the Mentee's Holistic history, the Program-level Locked/Active/Closed/Archived availability (Mentors see only Phases in the sequence; non-Teachers also see Archived Phases on `Phase N (archived)` tabs), and the Mentee-level Pending/Skipped/Completed progress
- Active is the Program's current Phase for a Grade: the default selection and the only Phase that takes Mentor writes. A Mentor sees only Phases in the sequence (an Archived or never-visible Phase URL redirects a Teacher to the Mentee's Active Phase, and the Student Phase JSON endpoint answers 404 with no title); a Closed Phase shows its Notes read-only with a closed notice, no Notes form, and a disabled Add notes control. Non-Teachers also read Archived Phases on a `Phase N (archived)` tab showing Guidance, Questions, submitted Notes, and Follow-up Notes, read-only
- An applicable Locked Phase shows a disabled Phase number and title but exposes no Guidance, Questions, or Notes form until an Admin opens it
- A Mentee who was already mapped when a Phase became available starts Pending for that Phase; activating a later Phase does not change that derived progress, but it closes the earlier Phase, so an earlier Phase left Pending or Skipped can no longer be completed. The Mentor's Phase tab then reads Closed instead of Open or Skipped, while a Completed Phase still reads Completed
- Because LMS has no trustworthy historical Holistic eligibility-start date, a Mentee's first Mapping in that Program and academic year (across all Schools, not narrowed by School scope or School filter, so Students & Progress matches the Student page) is the v1 starting point: applicable Phases ordered before the current Active Phase start Skipped, while the Active and later applicable Phases start Pending when available; if no Phase is Active, nothing is initially Skipped
- A Skipped Phase can be worked on only while it is its Grade's Active Phase (which happens only after an Admin re-locks a later Phase); for its authoring current Mentor the first non-empty Notes draft changes it to Pending, and Notes submission changes Pending or Skipped to Completed. Non-author progress surfaces treat the draft as absent, so an otherwise Skipped Phase stays Skipped. A draft left unsubmitted when its Phase closes stays visible to its author, read-only, and can never be submitted
- Pending, Skipped, and Completed are system-derived with no manual status control; only the authoring current Mentor sees a saved Notes draft as Pending with the Draft saved indicator, non-authors derive status without that draft, and only Notes submission creates Completed status
- Grade 12 launch Mentees with no LMS Grade 11 Holistic history see only their real configured Grade 12 Phases, each with its per-Grade `Phase N` (4 to 6); a real Locked Phase remains disabled with no persisted Notes access until it is opened
- In later academic years, a Grade 12 Mentee sees their real prior-year Grade 11 Phase history instead of placeholders, alongside current Grade 12 Phases
- A prior-year Phase is always Closed for a current Mentee: the current Mentor reads its submitted Notes and Follow-up Notes but cannot start, complete, or correct it; the historical Phase definition and Program state remain frozen
- V1 stores one complete **Phase Guidance** Markdown body per Phase; it has no separate Phase Overview fields or top-of-page Overview section
- Mentorship Admins author **Phase Guidance** directly in LMS; v1 has no Markdown-file upload, PDF path, rich-text editor, fixed content template, or runtime placeholder substitution
- The **Phase Guidance** editor and live preview appear side by side on wide screens and switch through an Edit/Preview control on narrow screens; preview shows unsaved text, while persistence requires explicit Save
- **Phase Guidance** supports safe headings, paragraphs, emphasis, lists, blockquotes, separators, and web links; raw HTML, scripts, images, video, iframes, and embedded content are not rendered
- A Locked Phase or Replacement Draft may be saved with empty **Phase Guidance**, but neither can go live (Open or Replace) without non-empty valid Guidance; an Open but unstarted Phase may replace Guidance but cannot clear it
- **Phase Guidance** has no separate Publish action: Opening the Phase exposes saved Guidance to Mentors, and saving an Open but unstarted Phase warns the Admin and updates the Mentor view immediately
- Each **Phase Guidance** Save records mutation actor/time and rejects stale concurrent edits without discarding the second Admin's unsaved text
- V1 does not retain or expose pre-freeze **Phase Guidance** revisions; each Save replaces current content, the first persisted Notes data freezes the final content with the historical Phase, and Copy Previous Year creates an independent editable copy
- Each **Holistic Phase** has one or more ordered, stable-ID **Post-Session Questions**, all free-text in v1; Admins explicitly Save the current set, and v1 has no question-version browser
- Before the Phase starts, Admins may add, edit, remove, and reorder **Post-Session Questions**; after the first non-empty Notes draft autosaves, the question set is read-only
- Only an active Staff Management Teacher assigned to a School in a supported Holistic Program is eligible to be a **Holistic Mentor**
- Holistic Mentor eligibility and Mapping access are scoped independently to each launch School where the Teacher has an active Teacher seat; a Teacher with multiple eligible seats can use each School's mapping roster, including before they have any assigned Mentees
- An eligible Teacher retains their normal access outside Holistic Mentorship; inside Holistic Mentorship they can see the School's mapping roster but can read full Holistic data only for their assigned Holistic Mentees
- A Student is eligible to be a **Holistic Mentee** when they are a non-dropout current Grade 11 or 12 Student, roster-attributed to the same supported Program and School as the eligible Teacher; Student Profile completion, historical-note availability, and Phase state do not affect Mapping eligibility
- Holistic Mentor eligibility is not Grade-scoped, and v1 places no maximum on a Mentor's active Mentee count
- An eligible Teacher can bulk-assign only Unassigned Students to themselves and can remove their own Mentee assignments from the **Holistic Mentorship Tab**; a Teacher cannot take over a Student who has an active Mapping to another Holistic Mentor
- A **Holistic Mentorship Admin** or **Admin** can assign an eligible Student, reassign an active Mapping to another eligible Holistic Mentor, or remove an active Mapping in the current academic year; earlier academic years remain read-only, V1 has no Mapping CSV import, and historical source Mentor details do not create live **Holistic Mentor-Mentee Mappings**
- A Holistic Mentee has at most one active **Holistic Mentor-Mentee Mapping** per academic year
- Teacher self-unassignment requires confirmation but no approval, notification, or entered reason; each **Holistic Mentorship Admin** or **Admin** assignment, reassignment, or removal requires confirmation and a non-empty free-text audit reason of at most 500 characters
- Manual Mapping changes are transactional and concurrency-safe; a stale action fails and reloads current state, and a bulk Teacher claim changes every selected Student or none
- **Holistic Mentor-Mentee Mappings** retain their School, Program, academic year, Mentor, Student, start/end times, immutable actor identity snapshot, optional canonical User reference, action or system source, and audit reason as history; v1 has no separate Mapping-history view or export
- At academic-year rollover, an active **Holistic Mentor-Mentee Mapping** creates a new-year Mapping only when both Mentor and Mentee remain eligible at the same School; the prior-year Mapping remains as history
- Losing Mentor eligibility automatically ends affected active Mappings, makes those Students unassigned, and removes the former Mentor's access without blocking the staff change
- Live eligibility is the access boundary for Holistic Profile, Context, Notes, and Mapping actions; an active Mapping row alone never grants access
- AF LMS reconciles stale active Mappings before Holistic roster, progress, direct Student, Profile, Notes, and Mapping work; School/Program enrollment writes may leave the row active until that next Holistic request
- Reconciliation ends ineligible Mappings idempotently, preserves submitted Notes and Mapping history, and erases unsubmitted draft answers with a content-free audit; v1 has no cross-School transfer workflow
- Hard-deleting a User is blocked when Holistic Mapping or authored-Notes history exists
- Only a Holistic Mentee's currently assigned **Holistic Mentor** can draft and submit that Mentee's Post-Session Notes
- A Holistic Mentee's currently assigned **Holistic Mentor** may read prior submitted Post-Session Notes for that Mentee but may edit only Notes they authored; a former Mentor loses access after reassignment, Admins remain read-only, and no reopen workflow is required
- Each Mentee and Phase has one **Post-Session Notes** answer set for the Phase's main conversation; an extra offline conversation after submission is recorded as a separate **Follow-up Note** rather than by editing Post-Session Notes
- A Mentee's currently assigned **Holistic Mentor** may add **Follow-up Notes** only to the Active Phase of the Mentee's current Grade, and only after that Phase's Post-Session Notes are submitted, regardless of who authored them; a Closed Phase, including every prior-year Phase, takes no new Follow-up Notes. The same Mapping, dropout, and privacy guards as Notes writes apply, and Admins, Holistic Mentorship Admins, Program Managers, and Program Admins are read-only
- **Follow-up Notes** answer three fixed free-text questions shared by every Program, Grade, and Phase: what challenges the Student talked about, what solutions the Mentor suggested, and whether the Student was able to follow the previously shared action plan; each is optional, but at least one must be answered
- **Challenge Categories** belong only to **Post-Session Notes**; **Follow-up Notes** do not carry them
- **Challenge Categories** form two fixed groups shared by every Program, Grade, and Phase. Academic: Subject/concept issues; Backlogs, revision & workload; Exam/Test related issues; Test performance & preparation; Other. Non-academic: Time management & distractions; Low confidence/motivation; Adjustment difficulties; Wellness (health, sleep etc.); Emotional & social stress; Career uncertainty; Financial challenges; Communication & language; Other
- A Mentor selects any number of **Challenge Categories** in each group without a per-category note; the Phase's free-text Post-Session answers carry the detail
- Submitting **Post-Session Notes** requires at least one **Challenge Category** in each group; each group also offers `No major issue reported`, which cannot be combined with another Category in that group
- Post-Session Notes submitted before **Challenge Categories** existed stay without Categories; LMS does not backfill or prompt for them
- A **Challenge Category Heatmap** cell is the percentage of Students with Category-bearing submitted Post-Session Notes in that School and scope whose Notes carry that Category; each School row shows that Student count as its base, and drafts and Notes without Categories never count
- Under All Phases, the **Challenge Category Heatmap** counts only Phases in the sequence (leaving Archived Phases and Replacement Drafts out) in both single-Program and All-Programs mode: a Student counts toward a Category when any of their Category-bearing submitted Notes across in-sequence Phases in that Grade and academic year carries it. An Archived Phase can still be picked individually in single-Program mode (listed after in-sequence Phases as `Phase N (archived)`), and its CSV filename ends in `-archived`
- A **Challenge Category Heatmap** can combine all Programs only across all Phases; a single-Phase view is limited to one Program because Phases belong to one Program's Phase Plan
- The **Challenge Category Heatmap** is visible to the same roles and School scope as **Students & Progress**; Teachers do not see it
- A **Follow-up Note** has no draft and cannot be edited or deleted after it is saved; a correction is recorded as another Follow-up Note
- A **Follow-up Note** records its author and system save time but no manually entered conversation date; a Mentee and Phase have no limit on Follow-up Notes
- **Follow-up Notes** are readable by the same audience as submitted Post-Session Notes, appear only on their own Phase, do not feed Student Context, do not change Phase progress, and remain as history when a Mapping ends
- **Dictation** is offered only where a Holistic Mentor can edit the answer: draft Post-Session Notes, the author's Edit of submitted Notes, and a new Follow-up Note, all in the Grade's Active Phase only; read-only viewers and Closed Phases never show it, LMS refuses a recording for a Closed Phase before it is transcribed, and Blended Learning and School Visit forms have no Dictation
- **Dictation** text is always English (owner decision, 2026-11-16: many Mentors and readers speak Hindi but cannot read Devanagari). Speech-to-text output that is already English is used as returned; anything else is translated in full, with only hesitation sounds (uh, um) left out, and never summarised or rewritten. If the translation fails, the recording fails like a failed transcription and the untranslated text is never shown. The text is added to the end of the answer and from then on is ordinary answer text, saved and limited like typed text and carrying no mark that it was dictated
- One **Dictation** recording lasts at most five minutes, and a Mentor may dictate at most thirty minutes in a day
- Every **Dictation** recording that LMS passes on for transcription counts toward the day's thirty minutes, whether it returned text, failed, heard nothing, or the Mentor left before the text came back; a recording dropped before it is sent, or one LMS refuses before transcription (the Mentor is signed out or may not write those Notes, or the recording is empty, too long, too large, in an unsupported format, or over the day's time), does not count
- Every **Dictation** recording passed on for transcription leaves one **Dictation Usage Record** holding the Mentor, School, Program, whether it was for Post-Session Notes or a Follow-up Note, audio seconds, characters returned, outcome, the language code the speech-to-text service reported, whether translation was not run, skipped, succeeded or failed, and time; it never holds the Student, the Question, the text, or the audio
- **Post-Session Notes** cannot be submitted or saved, and a **Follow-up Note** cannot be saved, while a **Dictation** recording in that form is still being recorded or transcribed; the Mentor finishes dictating first, so the dictated words are part of what is saved. Leaving the form (Cancel, closing, or leaving the page) still drops a recording in progress
- Draft **Post-Session Notes** allow partial answers and autosave with visible state, but opening or viewing a blank form does not persist data or freeze the Phase
- An unfinished Notes draft and the fact that it has been saved are visible only to its author while they remain the current Mentor; Program Managers, Program Admins, Holistic Mentorship Admins, and Admins derive progress as though the draft does not exist (normally Pending, while an otherwise Skipped Phase remains Skipped) until Notes are submitted
- If a Mapping ends before Notes submission, LMS warns when applicable, discards the draft content, records a content-free actor/time/reason audit event, and gives the replacement Mentor a blank form
- Submitting **Post-Session Notes** requires every configured answer and confirmation, records submitter/time, marks the Mentee's Phase Completed, and exposes the answers to authorized Admins and future assigned Mentors
- Submitted **Post-Session Notes** are read-only by default; their author while currently assigned may explicitly Edit notes and Save changes with confirmation, without autosave, reopen, resubmit, or changing Completed status
- When Student Context comes from earlier **Post-Session Notes**, LMS uses the latest earlier Phase in the sequence in Plan order that has submitted Notes, regardless of opening or submission order; Archived Phases, Replacement Drafts, drafts, and intervening Phases without submitted Notes are skipped, and a later ordered Phase can never supply context to an earlier one
- For a continuing Grade 12 Student, that backward search crosses the academic-year boundary into the Student's real Grade 11 history; if Phase 4 has no submitted Notes but Phase 3 does, Phase 5 uses Phase 3 Notes
- Notes-based Student Context is live: an authorized edit to submitted **Post-Session Notes** immediately updates every later Phase that resolves to those Notes, without storing a separate context snapshot
- Notes-based Student Context shows every source Phase Question and its latest submitted answer in source order plus the last-updated date; it does not show the authoring Mentor's name in v1
- If a later Phase has no earlier submitted **Post-Session Notes**, its Student Context shows that no previous session notes are available; the Student Profile is not reused as a later fallback, and missing context never blocks Notes work
- For a launch Grade 12 Student in Programs 1 or 78, non-empty imported **Historical Holistic Notes** take precedence over the Student Profile in the first real Phase; Students without any substantive migrated answer see their Profile instead of an empty historical record
- For those launch Grade 12 Students, **Historical Holistic Notes** remain the fallback context in later Phases until a newer applicable Phase has submitted Post-Session Notes; the guarded import resolves one selected Program at a time, keeps the fixed reviewed Program 1 baseline, and requires reviewed Program 78 dry-run counts before an EMRS apply. Programs 74, 94, 88, and 99 are runtime-supported but have no historical source import or inherited baseline.
- Historical Notes-based Student Context shows all four source Questions in their original order; a missing source answer is shown as `No response recorded` rather than omitted or synthesized
- Historical Notes-based Student Context does not display a legacy Mentor or session date because the source cannot verify those consistently; uncertain source attribution and timestamps remain migration provenance only
- **Post-Session Notes** store system-generated first-draft, first-submitted, and last-edited timestamps but no manually entered conversation date
- V1 stores only the latest official Notes content plus content-free mutation audit events; it has no old-answer snapshots, content-revision browser, or per-read audit
- Notes writes use first-successful-write concurrency; a stale tab preserves local text but must reload, and stale Submit cannot complete or overwrite newer content
- Program Managers and Program Admins have scoped read-only Holistic Mentorship access for supported Programs inside their resolved School scope
- **Holistic Mentorship Admin** is a dedicated LMS role, not an additive capability combined with another LMS role or a Centre designation
- An **Admin** automatically receives the same Holistic Mentorship feature access without becoming a **Holistic Mentorship Admin**
- In v1, the **Holistic Mentorship Admin** role grants access only to Holistic Mentorship; access to other LMS features is deferred
- A **Holistic Mentorship Admin** can view the School and staff context needed for Holistic Mentorship across all launch Schools, but can edit only Holistic Mentorship records
- Program Managers and Program Admins can view mapped Holistic Mentees, filtered progress, filtered CSV exports, Challenge Category Heatmaps, Student Profiles, active/closed/archived Phase Guidance, submitted Post-Session Notes, and Follow-up Notes (including Archived Phases, and Performance-tab Mentor Notes with ` (archived)` on Archived titles) only inside their resolved School, Program, and Academic Year scope; they cannot see draft Notes, Replacement Drafts, or Phase Setup, and cannot make Holistic Mentorship changes
- A **Holistic Mentorship Admin** or **Admin** can view mapped Holistic Mentees and their current Mapping status across all supported Programs
- For the current academic year, **Students & Progress** counts Eligible, Assigned, and **Unassigned Students** alongside Mentee progress; its Student list shows Holistic Mentees by default and lists **Unassigned Students** only when the viewer selects Unassigned
- In **Students & Progress**, Eligible, Assigned, and **Unassigned Student** counts describe coverage for the selected School, Grade, and Student search, and do not change with the Phase, Mentor, or Progress filters; Pending, Completed, and Skipped counts continue to follow every filter
- When a single Holistic Mentor is selected in **Students & Progress**, coverage counts are not shown and **Unassigned Students** cannot be selected, because an **Unassigned Student** has no Mentor
- **Students & Progress** shows no Eligible or **Unassigned Student** counts for earlier academic years, because LMS has no trustworthy historical eligibility; earlier years show only Students who had a Mapping that year
- Every role that can open **Students & Progress** sees **Unassigned Students** only inside the School scope it already has
- The **Students & Progress** School filter offers only Schools with at least one Holistic Mentee
- **Students & Progress** counts and lists **Unassigned Students** only from Schools with at least one Holistic Mentee; a School with no Holistic Mentees contributes nothing to the Eligible or Unassigned totals and is reviewed through its School assignment coverage instead
- School-level assignment coverage shows eligible, assigned, and unassigned Students, Mentors with active Mappings, assignment coverage percentage, and completed, pending, and no-active-Phase counts inside the actor's permitted scope
- Program Managers, Program Admins, Holistic Mentorship Admins, and Admins can open an eligible Student's read-only Holistic Mentorship details inside their detailed Student scope, including from assignment coverage when the Student is unassigned; Teachers can open details only for their own Mentees
- A **Holistic Mentorship Admin** or **Admin** can read every in-scope Holistic Mentee's Student Context and submitted Post-Session Notes, manage current-year Mentor-Mentee Mappings with confirmation and an audit reason, configure Phases, and request missing or failed Profile regeneration; they cannot see draft Notes or author or edit Post-Session Notes
- Holistic Mentorship Teacher and Admin workspaces include an in-context **View tutorial** link that opens the matching role guide in a new tab; the guide stays inside LMS and uses the same Teacher School-scope or Admin Program-scope access check as the workspace
- A **PM** creates **Visits** to a **School**
- A **Visit** has many **Actions** (each with an **Action Type**)
- A **PM** completing a Visit requires every **Action Type** except `school_staff_interaction`
- An **Admin** may complete any scoped Visit without required **Action Types**, including a Visit started by a **PM**
- A **Program Admin** may complete their own Visit without required **Action Types**
- A **Program Admin** may soft-delete only their own in-progress Visit; Visits started by other users and completed Visits cannot be deleted by a **Program Admin**
- Optional **Actions** may be skipped entirely by an **Admin** or **Program Admin**, but an **Action** they start must still pass its existing required-field validation before it can be completed
- No role may complete a Visit while one of its **Actions** remains `in_progress`
- Every Visit requires a valid GPS reading at start and completion, including Visits managed by an **Admin** or **Program Admin**
- The `read_only` permission flag still prevents Visit creation and management for every role; a read-only **Program Admin** retains scoped view access only
- A completed **Program Admin** Visit is read-only to that Program Admin; only an **Admin** may correct completed Action data
- **Soft Delete** on a **Visit** cascades to its child **Actions**
- A **Visit Teacher** is visible in School Visit teacher pickers because they are visible in Staff Management, not because they have broad LMS teacher permissions
- A **Visit Teacher** uses the active LMS permission ID as its picker identity while Staff Management teacher seating determines list membership
- A **Visit Teacher** picker label uses the Staff Management person name, then active LMS permission name, then email
- A **Visit Teacher** must have an active LMS permission; removing that permission removes them from Staff Management and from School Visit teacher pickers
- A **Visit Teacher** does not require `user_permission.role = "teacher"`; the real teacher profile and teacher-type Centre seat define teacher membership
- A pending Staff Management teacher is not a **Visit Teacher** until they have a real teacher profile and active Centre seat
- An exited Staff Management teacher is not a **Visit Teacher**
- **Visit Teacher** semantics apply consistently to Classroom Observation, AF Team Interaction, and Individual AF Teacher Interaction
- If a **School** has multiple active linked **Centres**, School Visit teacher pickers include **Visit Teachers** from all of those Centres
- A **Visit Teacher** seated at multiple active Centres linked to the same **School** appears once in School Visit teacher pickers
- Teachers seated at inactive **Centres** are not **Visit Teachers** for new School Visit actions
- If Staff Management has no active **Visit Teachers** for a **School**, School Visit teacher pickers show an empty state rather than falling back to LMS teacher permissions
- A **Visit Teacher** must hold a teacher-type Centre seat role, not a PM-type seat role
- Individual AF Teacher Interaction completion validates "all teachers recorded" against the same **Visit Teacher** source used by School Visit teacher pickers
- Existing School Visit action data is not migrated when **Visit Teacher** sourcing changes; saved teacher names remain historical data, while new picker and completion rules use the current **Visit Teacher** source
- `/api/pm/teachers` is the shared School Visit **Visit Teacher** source; Classroom Observation does not get a separate teacher API
- School Visit permissions gate access to **Visit Teacher** pickers; Staff Management admin permission is not required to select a teacher during a Visit
- The **Visit Teacher** source change is limited to shared School Visit teacher lookup and Individual AF Teacher Interaction completion validation; it does not change Staff Management, Visit payload shape, picker UI, or completed Visit summaries
- A **Blended Learning Mentee** has at most one active **Blended Learning Mentor-Mentee Mapping** per academic year; reassignment ends the old Mapping, and the Student's **Conversations**, **Attempts**, and **Action Items** stay with the Student
- A **Blended Learning Mentor** sees only their own **Blended Learning Mentees**; a **Blended Learning Admin** sees every Mentor's Mentees and every **Mentor Flag**
- A **Conversation** has zero or more **Action Items**, zero or more photo attachments, and zero or more **Mentor Flags**, at most one per **Flag Recipient**
- A **Conversation Draft** becomes a **Conversation** only when the Mentor saves it; a draft does not change **Last Contact**, **Talk to First**, counts, or **Mentor Flags**; a Mentee has at most one open draft
- A saved **Conversation** is not edited; a later Conversation can mark earlier **Action Items** done
- An **Action Item** belongs to exactly one **Conversation** or one **Common Action Item**; a Mentee gets a **Common Action Item** at most once
- A **Mentor Flag** to **Emotional Well-being** notifies its recipient by email without the notes or comment; Physics, Chemistry, and Maths Teacher flags notify no one until those people are named
- The **School Visit Summary** covers only Schools with an active physical **Centre**; JNV NVS Students' data never appears on it
- A **Visit Concern** or **Visit Highlight** belongs to one **School**, not a **Centre**, because a **Visit** is to a School
- Only completed **Visits** contribute to **Visit Concerns** and **Visit Highlights**
- A new mention of an existing **Visit Concern** attaches to it rather than creating a new one, so its **Concern Resolution** history stays with it
- A resolved **Visit Concern** reopens automatically when a **Visit** dated after its resolution mentions it again; a Visit dated on or before the resolution never reopens it
- The **Test Attendance Tab** is for JNV NVS only; a **PMU Manager**, a **PMU Govt School User**, and an **Admin** can view it, and nobody edits anything on it
- A **Monthly Test** has many **Papers**; both which Papers belong to it (switched-on System-wide Mandated Test sessions in the `EnableStudents` auth group for grades 11 and 12 in the current academic year, grouped by IST start month and named after that month) and each Paper's grade and opening and closing times come from the LMS `session` table
- A **Paper** belongs to one **Paper Series**, decided by its grade and the label in its name ("NVS G12 JEE October Test" is in Grade 12 · JEE); a Paper whose name cannot be read is a Paper Series of its own
- Two sessions of one **Monthly Test** with the same grade and name label count as one **Paper** on the NVS Performance tab, their Students combined
- On a JNV NVS School page the Performance tab is built around **Papers** and **Paper Series**; a **PMU Manager**, a **PMU Govt School User**, and an **Admin** can view it, and physical-centre Schools keep their own Performance tab
- The NVS Performance tab counts every Student who opened a **Paper**, submitted or not, and shows a score as marks divided by maximum marks, so a score can be negative
- The NVS Performance tab lists every **Paper** of a **Monthly Test** for the grade, including one no Student of the School opened, and a **Monthly Test** appears on it once the first of its Papers has results
- A Student can be both **Struggled** and **Under 90 Min** on the same **Paper**
- A **Weak Subject** or **Chapter To Focus On** is decided on the School's average alone, however few Students sat the **Paper**; a Paper whose questions carry no chapter has no chapter level
- The NVS Performance tab counts Students for a **Monthly Test** by the same list and joining rule as the **Test Attendance Tab**, and a Student with a result for a **Paper** always shows for it
- An all-JNV or region average on the NVS Performance tab is taken over all JNV NVS Students who opened the **Paper**, pooled, not over School averages
- A **Monthly Test** is running from the earliest opening time to the latest closing time among its **Papers**
- **Exam Preparing For** does not decide which **Paper** a Student sits: a Student may open any Paper of the **Monthly Test**, and more than one
- A Student has one **Test Attendance Status** per **Monthly Test**, the furthest state reached on any of its **Papers**; Submitted on one Paper makes the Student Submitted
- The **Test Attendance Tab** lists the same Students as the Enrollment tab: JNV NVS Students of the School who have not dropped out
- The **Test Attendance Tab** groups Students by grade and **Exam Preparing For**, not by **Paper**; each Student is counted once
- A **Paper** opened or submitted after its **Monthly Test** closed still counts towards the Student's **Test Attendance Status**
- A grade that had no **Paper** in a **Monthly Test** is left out of that Monthly Test
- A Student is counted for a **Monthly Test** only if they joined JNV NVS on or before the day it closed (IST); a Student who joined while it was still running is counted for it, and one with no joining date on record is counted
- A Student's joining date for this rule is their earliest JNV NVS batch enrollment in the academic year, so a later move between NVS batches does not remove earlier **Monthly Tests**
- A **Monthly Test** appears on the **Test Attendance Tab** once at least one of its switched-on **Papers** has opened; switched-off sessions are skipped, and two rounds starting in the same month appear as one Monthly Test
- The **Test Attendance Tab** covers grades 11 and 12; a Student with no **Exam Preparing For** is grouped under "Not set"
- A **Follow Up Tag** or **Not Submitting Tag** always needs 2 misses; a Student counted for only one **Monthly Test** is never tagged, and a running Monthly Test never counts towards a tag
- The submitted state on the **Test Attendance Tab** is read from the warehouse attendance table at the 15-minute cadence (etl-next#238); the tab launches only once that is in production
- An **Exam Application** belongs to one Student and one **NVS Exam**; a Student has at most one per NVS Exam, and a Student with none is Not recorded
- **Exam Applications** live in the shared `student_exam_record` table, alongside physical-centre and Blended Learning registrations, and are written through the DB Service; a row there is an application unless it is marked not applied, and every other reader of the table skips not-applied rows
- Each **NVS Exam** pairs a shared `exam_occurrence` (exam, year, optional session, and registration open/close dates) with NVS-specific settings (**Exam Preparing For** stream, *In To record*, and visibility); an Admin adds an **NVS Exam** only from existing competitive exams in the `exam` table
- JEE Mains is two **NVS Exams**, "JEE Mains Session 1" and "JEE Mains Session 2", each with its own registration window and its own **Exam Application Status** per Student, backed by the Student's single JEE Mains `student_exam_record` row so the application number is shared automatically
- The **Exam Data Tab** shows a Student's Engineering, Medical, CA, CLAT, or NDA choice as **Exam Preparing For**, as the Enrollment tab and the **Test Attendance Tab** do
- The **Exam Data Tab** shows `exam` table names as they are ("JEE Mains", "CA", "NCHMJEE"); a friendlier name is made by renaming the `exam` row, not by a separate NVS name
- Every **NVS Exam** belongs to one exam year, and there is one list of NVS Exams for all JNV NVS Schools in that year; the **Exam Data Tab** shows the current year only (a way to reach an earlier year, and copying the list into a new year, are a follow-up due before April 2027)
- The **Exam Data Tab** lists the School's Grade 12 JNV NVS Students of the current academic year who have not dropped out, and shows only when the School has at least one; a Student who drops out or transfers keeps their saved **Exam Applications**, drops out of their old School's counts, and carries their entries to a new JNV NVS School automatically
- A PMU Govt School User (own School), a PMU Manager, and an Admin can record on the **Exam Data Tab**; a read-only account of those roles can view it but not change it
- A Student cannot have the same application number on two **NVS Exams** (including hidden ones), except "JEE Mains Session 1" and "JEE Mains Session 2"; two different Students may have the same number
- An Applied **Exam Application** is saved only with a valid application number; until then the row is a draft: it exists only in the recording user's browser, shows as Applied, and counts as Not recorded on the **Exam Data Tab**'s cards and tiles. A row is a draft when the number field is empty, the number was refused as already used for another exam, a saved number was blanked, or the save failed; the saved entry stays as it was until a save succeeds
- *In To record* turns on automatically on the opening date (IST) once both opening and closing dates are set; turning it off manually stays off across closing-date extensions, while pushing the opening date into the future (or clearing dates) resets the override
- *In To record* can be switched by an Admin only while the **NVS Exam** is visible and its registration has opened; switching it sets `to_record_off` to the opposite
- Hiding an **NVS Exam** keeps all saved **Exam Applications**, turns *In To record* off, and removes the exam everywhere on the **Exam Data Tab** (including "Other exams applied"); `to_record_off` itself is left as it was
- Making an **NVS Exam** visible again after its registration opened leaves *In To record* off until an Admin turns it on (`to_record_off` becomes true); making it visible before it opens lets it turn on by itself at the opening date
- **AI Test Insights** is for physical-centre Programs only and never appears on JNV NVS pages; it is independent of **Holistic Mentorship** and **Blended Learning Mentoring**
- **AI Test Insights** has no mentor-mentee mapping: a Teacher with access to a School can open any listed Student of that School
- The **AI Test Insights Tab** lists JEE Students only; a NEET Student is not listed
- A JEE Student is one whose stream is engineering (`engineering`, `engg` or `pcm`, any case); a Student with a blank stream is not a JEE Student
- A Teacher generates **Test Insights** and writes **Session Notes**; Program Managers, Program Admins and Admins read both and write neither
- A **Test Insight** is generated from the Major, Full Syllabus and Mock tests the Teacher ticks among those the Student has submitted in the current academic year; Part and Chapter tests cannot be ticked
- A **Test Insight** is generated by AI Mentorship Guide; the LMS never generates one itself
- A Student has at most one running **Insight Request** at a time
- Asking again for the same Student and the same tests shows the **Test Insight** that exists; generating again needs a confirmation and keeps the earlier **Test Insight** in history
- An **Insight Session** exists once its **Session Notes** are submitted; it records the **Test Insight** that was open, if any, and the date the conversation happened as entered by the Teacher
- The **Test Insight** an **Insight Session** records is the one the AI Summary card showed when the Teacher pressed Submit, and only when it was a finished one; while the card shows a failed, no-data, waiting or running request, the **Insight Session** records none. Later edits of the **Session Notes** keep it
- A **Test Insight** can exist without an **Insight Session**, and an **Insight Session** can exist without a **Test Insight**
- A Student's History timeline on the Student page covers the Student across Schools and academic years: every submitted **Insight Session** by any Teacher and every finished **Test Insight** no **Insight Session** records, newest first, whatever School or Program each was recorded under; a **Test Insight** an **Insight Session** records shows inside that session only, and drafts and unfinished requests never show
- Draft **Session Notes** are visible only to their author; submitted **Session Notes** are visible to every Teacher with access to the School, whoever held the **Insight Session**
- Only the author can edit submitted **Session Notes**, and each edit is audited
- Submitted **Session Notes** from a Student's earlier **Insight Sessions** are given to the next **Test Insight** as input: each new **Insight Request** carries a copy of the Student's submitted **Session Notes** of the current academic year, by any Teacher, newest first (by session date, then submit time), at most 5. Drafts and earlier years are never copied. The copy is written with the request and never updated, so a later edit of those **Session Notes** does not change a request already made
- **AI Test Insights** has no Pending or Completed status; the **AI Test Insights Tab** shows each Student's count of **Insight Sessions** and of **Test Insights**
- **Staging** runs `main` (deployed automatically on merge in both `af_lms` and `db-service`), and **Production** runs `release` (deployed when `main` is merged into `release`, matching `db-service`); PR pushes never deploy to **Staging** or a **Staging Slot**
- An LMS **Staging Slot** runs one LMS branch and chooses its backend (`staging` by default, or a DB **Staging Slot**)
- A DB **Staging Slot** runs one DB Service branch against its own `staging_slot_N` database on the existing staging database server, so its migrations never touch **Staging**
- Every DB **Staging Slot** deploy starts with a **Slot Reset** by default (skipping it is an explicit `keep_data` opt-out), so a branch never inherits another branch's migrations or edited-migration conflicts
- LMS flows that finish through external services / ETL (Holistic profiles, Blended Learning drafts, AI Test Insights) write to **Staging**; LMS-only PRs can test them pre-merge in an LMS **Staging Slot** pointed at `staging`, whereas an LMS **Staging Slot** pointed at a DB **Staging Slot** disables external Staging writes (`APP_ENV=testing`), and PRs needing both a DB migration and an external service test after merge on **Staging**

## Example dialogue

> **Dev:** "When a **PM** deletes a **Visit**, do we also delete the **Actions**?"
> **Domain expert:** "Yes — cascade **soft delete** all child **Actions** in the same transaction. A dangling action with no parent visit makes no sense."

> **Dev:** "Can a **Program Admin** delete a **Visit**?"
> **Domain expert:** "Yes, but only their own in-progress Visit. Visits started by another user and completed Visits remain read-only to a **Program Admin**."

> **Dev:** "Can a completed **Visit** be deleted?"
> **Domain expert:** "No — completed visits are auditable records. Only `in_progress` visits can be deleted."

## Flagged ambiguities

- "school code" vs "UDISE code": `school.code` is an internal short identifier; `school.udise_code` is the government-issued UDISE. Both identify a school but in different contexts. API routes use UDISE in URLs.
- "center/centre" in the imported CRUD export means **Centre**, not **School**.
- Centre `name` alone is not an identity; `JNV Adilabad` appears as separate CoE and Nodal centres in the source export.
- The imported source `program` column populated the legacy centre-level stream field; issue #252 supersedes it with grade-specific **Centre Exam Tracks** entered from the reviewed mapping Sheet.
- Centre option labels are configurable option data; Centre rows should store stable codes rather than labels.
- "admin" vs "program_admin": These are distinct roles. An `admin` may manage any scoped Visit; a `program_admin` may manage only their own in-progress Visits and otherwise has scoped read access. Feature permissions vary: for #155 Student Addition, `program_admin` is intentionally allowed to write student data. The naming is confusing — always use the full term.
- "deleted" for actions vs visits: Actions already support soft delete (`deleted_at` on `lms_pm_school_visit_actions`). Issue #35 extends this to visits (`lms_pm_school_visits`).
- "mentorship" as a UI label vs domain terms: the School page has a **Holistic Mentorship Tab**; do not use a generic Mentorship Tab as an umbrella for mentoring surfaces.
- "teacher" in School Visit forms means **Visit Teacher**, not every `user_permission.role = "teacher"` account.
- "flag": a **Mentor Flag** belongs to one Conversation and names a Flag Recipient; it is unrelated to the School roster's needs-intervention flag.
- "action": an **Action** is part of a School Visit; an **Action Item** is a follow-up agreed in a Blended Learning **Conversation**.
- "mentor" alone is ambiguous across Holistic and Blended Learning Mentoring; always use the full term.
- "voice note" / "voice-to-text": **Dictation** produces answer text in Holistic Mentorship and keeps no audio; a **Call Recording** is a kept audio file of a Blended Learning Conversation. Issue #500's "Post-Mentorship Notes" are **Post-Session Notes**.
