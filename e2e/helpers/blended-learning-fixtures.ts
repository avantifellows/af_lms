import type { PoolClient } from "pg";
import { CURRENT_ACADEMIC_YEAR } from "../../src/lib/constants";

// Blended Learning Mentee-list (#442), Mentee-detail (#444), logging (#445),
// Action Item (#446), Mentor Flag (#447), draft review (#451) and Flags feed
// (#453) fixtures.
// Every date is a hand-written offset in IST calendar days from the seed's IST
// "today", which is the same IST date the app computes while the suite runs.
// Mentor A is the e2e-blended-mentor persona seeded by seedHolisticFixtures (#441).

export const BLENDED_MENTOR_A = {
  name: "Synthetic Blended Mentor",
  email: "e2e-blended-mentor@test.local",
};
export const BLENDED_MENTOR_B = {
  name: "Synthetic Blended Mentor B",
  email: "e2e-blended-mentor-b@test.local",
};

// Mentor C's Mentees exist only for the logging spec (#445), which appends
// Conversations and Attempts to them, one set per viewport. Other specs must
// not assert on Mentor C or these Mentees.
export const BLENDED_MENTOR_C = {
  name: "Synthetic Blended Mentor C",
  email: "e2e-blended-mentor-c@test.local",
};

// Mentor D's Mentees exist only for the Manage spec, which pushes Common
// Action Items to them. Other specs must not assert on Mentor D or them.
export const BLENDED_MENTOR_D = {
  name: "Synthetic Blended Mentor D",
  email: "e2e-blended-mentor-d@test.local",
};

// A team-lead Mentor with one Mentee of their own, who supervises Mentor B
// (view only: Sana and Tara, whose Flags the feed seeds) and whose earlier
// Supervision of Mentor A has ended. Only the supervisor spec asserts on them.
export const BLENDED_SUPERVISOR = {
  name: "Synthetic Blended Lead",
  email: "e2e-blended-lead@test.local",
};

type Grade = 12 | 13;
type FixtureMentee = {
  key: string;
  firstName: string;
  lastName: string;
  gender: "Male" | "Female";
  grade: Grade;
  programId: number;
  // `student.category`; NULL when left out.
  category?: string;
};

// Mentor A's active current-year Mentees.
export const MENTEES = {
  attemptLatest: {
    key: "A1", firstName: "Ira", lastName: "Attempt", gender: "Female", grade: 12, programId: 80, category: "Gen-EWS",
  },
  neverContacted: { key: "A2", firstName: "Kabir", lastName: "Never", gender: "Male", grade: 13, programId: 90 },
  thirtyDays: { key: "A3", firstName: "Meera", lastName: "Thirty", gender: "Female", grade: 12, programId: 81 },
  legacy: { key: "A4", firstName: "Nikhil", lastName: "Legacy", gender: "Male", grade: 13, programId: 91 },
  twentyNineDays: { key: "A5", firstName: "Zoya", lastName: "TwentyNine", gender: "Female", grade: 12, programId: 79 },
  recent: { key: "A6", firstName: "Rohan", lastName: "Recent", gender: "Male", grade: 12, programId: 82, category: "OBC" },
} as const satisfies Record<string, FixtureMentee>;

// The supervisor's own Mentee.
export const SUPERVISOR_MENTEE = {
  key: "S1", firstName: "Lata", lastName: "Lead", gender: "Female", grade: 12, programId: 80,
} as const satisfies FixtureMentee;

// Students Mentor A must never see.
export const OTHER_STUDENTS = {
  // Mentor B's; Mentor A's earlier Mapping to her has ended.
  reassignedToB: { key: "B1", firstName: "Sana", lastName: "Reassigned", gender: "Female", grade: 12, programId: 80 },
  mentorB: { key: "B2", firstName: "Tara", lastName: "OtherMentor", gender: "Female", grade: 13, programId: 92 },
  // Mapped to Mentor A in the previous academic year only.
  previousYear: { key: "P1", firstName: "Uday", lastName: "PastYear", gender: "Male", grade: 12, programId: 80 },
} as const satisfies Record<string, FixtureMentee>;

// Mapped to Mentor A for the current year and still active, but marked a
// dropout (`student.status = 'dropout'`), so Blended Learning leaves him out
// everywhere: the list, Mentor cards, the Flags feed, Common Action Item
// targets and his own page (a 404). He has DROPOUT_FLAG, the newest fixture
// flag, which no feed or badge may show.
export const DROPOUT_MENTEE = {
  key: "X1", firstName: "Yash", lastName: "Dropout", gender: "Male", grade: 12, programId: 80,
} as const satisfies FixtureMentee;
export const DROPOUT_FLAG = {
  conversationDaysAgo: 50, insertedHoursAgo: 6, comment: "Synthetic: a dropout's flag no feed shows",
} as const;

// Mentor C's Mentees for the logging spec (#445), per viewport: one never
// contacted (logs a Conversation), one whose last Conversation was
// LOGGING_LAST_CONVERSATION_DAYS_AGO IST days ago (logs an Attempt), and one
// never contacted that an admin logs for on Mentor C's behalf.
export const LOGGING_MENTEES = {
  desktop: {
    conversation: { key: "C1", firstName: "Charu", lastName: "Desk", gender: "Female", grade: 12, programId: 80 },
    attempt: { key: "C2", firstName: "Arun", lastName: "Desk", gender: "Male", grade: 13, programId: 90 },
    onBehalf: { key: "C3", firstName: "Bela", lastName: "Desk", gender: "Female", grade: 12, programId: 81 },
  },
  mobile: {
    conversation: { key: "C4", firstName: "Charu", lastName: "Mobile", gender: "Female", grade: 12, programId: 80 },
    attempt: { key: "C5", firstName: "Arun", lastName: "Mobile", gender: "Male", grade: 13, programId: 90 },
    onBehalf: { key: "C6", firstName: "Bela", lastName: "Mobile", gender: "Female", grade: 12, programId: 81 },
  },
} as const satisfies Record<string, Record<string, FixtureMentee>>;
export const LOGGING_LAST_CONVERSATION_DAYS_AGO = 5;

// Mentor C's Mentees for the Action Item spec (#446), one per viewport. Each
// has a Conversation ACTION_ITEMS_AGREED_DAYS_AGO IST days ago that agreed
// three Action Items: two still open and one ticked done by a Conversation
// ACTION_ITEMS_DONE_DAYS_AGO days ago.
export const ACTION_ITEM_MENTEES = {
  desktop: { key: "D1", firstName: "Devika", lastName: "Desk", gender: "Female", grade: 12, programId: 80 },
  mobile: { key: "D2", firstName: "Devika", lastName: "Mobile", gender: "Female", grade: 13, programId: 90 },
} as const satisfies Record<string, FixtureMentee>;
export const ACTION_ITEMS_AGREED_DAYS_AGO = 14;
export const ACTION_ITEMS_DONE_DAYS_AGO = 7;
export const EARLIER_ACTION_ITEMS = {
  // Open, owned by the Student.
  toTick: { text: "Synthetic: finish the optics DPP", owner: "student" },
  // Open, owned by the Parent.
  stayOpen: { text: "Synthetic: confirm the hostel fee date", owner: "parent" },
  // Done by the later Conversation.
  done: { text: "Synthetic: share the mock test schedule", owner: "mentor" },
} as const;
// Mentor C's Mentees for the Mentor Flag spec (#447), one per viewport, never
// contacted. The spec appends flagged Conversations to them.
export const FLAG_MENTEES = {
  desktop: { key: "E1", firstName: "Esha", lastName: "Desk", gender: "Female", grade: 12, programId: 80 },
  mobile: { key: "E2", firstName: "Esha", lastName: "Mobile", gender: "Female", grade: 13, programId: 90 },
} as const satisfies Record<string, FixtureMentee>;
// Mentor C's Mentees for the draft review spec (#451), one per viewport, never
// contacted. The spec gives each a ready Conversation Draft and saves it.
export const DRAFT_REVIEW_MENTEES = {
  desktop: { key: "F1", firstName: "Farah", lastName: "Desk", gender: "Female", grade: 12, programId: 80 },
  mobile: { key: "F2", firstName: "Farah", lastName: "Mobile", gender: "Female", grade: 13, programId: 90 },
} as const satisfies Record<string, FixtureMentee>;
export const LOGGING_LAST_CONVERSATION_SUMMARY = "Synthetic: planned the week's revision.";
// Mentor D's Mentees for the Manage spec: two mapped at seed, and one the
// spec maps later, to check that pushing again reaches only her.
export const MANAGE_MENTEES = {
  first: { key: "H1", firstName: "Gita", lastName: "Common", gender: "Female", grade: 12, programId: 80 },
  second: { key: "H2", firstName: "Hari", lastName: "Common", gender: "Male", grade: 13, programId: 90 },
  mappedLater: { key: "H3", firstName: "Isha", lastName: "Later", gender: "Female", grade: 12, programId: 80 },
} as const satisfies Record<string, FixtureMentee>;
// Mentor C's Mentees for the Profile Doc spec, one per viewport, never
// contacted in the app, each with LEGACY_CONVERSATION's summary on their
// Student Links row and its action items as open Profile Doc Action Items
// (from_profile_doc, positions 1..3), as the links importer loads them.
export const LEGACY_CONVERSATION_MENTEES = {
  desktop: { key: "G1", firstName: "Gita", lastName: "Desk", gender: "Female", grade: 12, programId: 80 },
  mobile: { key: "G2", firstName: "Gita", lastName: "Mobile", gender: "Female", grade: 13, programId: 90 },
} as const satisfies Record<string, FixtureMentee>;
export const LEGACY_CONVERSATION = {
  occurredOn: "2026-06-14",
  summary: "Synthetic: talked through the Profile Doc study plan and the hostel move.",
  actionItems: [
    { text: "Synthetic: finish the optics DPP", owner: "student" },
    { text: "Synthetic: share the mock test schedule", owner: "mentor" },
    { text: "Synthetic: confirm the hostel fee date", owner: "parent" },
  ],
  profileDocUrl: (key: string) => `https://docs.google.com/document/d/e2e-legacy-conversation-${key.toLowerCase()}`,
} as const;
// Mentor C's Mentees for the Screener Feedback spec, one pair per viewport,
// never contacted: "withLink" has a Screener link (screenerLink(key)) and no
// Profile Doc, "noLink" has no Student Links row. The spec appends
// Conversations and an Attempt to them.
export const SCREENER_MENTEES = {
  desktop: {
    withLink: { key: "J1", firstName: "Juhi", lastName: "Desk", gender: "Female", grade: 12, programId: 80 },
    noLink: { key: "J2", firstName: "Jai", lastName: "Desk", gender: "Male", grade: 13, programId: 90 },
  },
  mobile: {
    withLink: { key: "J3", firstName: "Juhi", lastName: "Mobile", gender: "Female", grade: 12, programId: 80 },
    noLink: { key: "J4", firstName: "Jai", lastName: "Mobile", gender: "Male", grade: 13, programId: 90 },
  },
} as const satisfies Record<string, Record<string, FixtureMentee>>;
// With a Screener link too; the spec saves two Conversations with feedback
// for her at once.
export const SCREENER_RACE_MENTEE = {
  key: "J5", firstName: "Kavya", lastName: "Race", gender: "Female", grade: 12, programId: 80,
} as const satisfies FixtureMentee;
// Mentor C's Mentees for the JEE form spec, never contacted, each with
// the JEE_REMINDER Common Action Item open. "mentor" is recorded by Mentor C,
// "mobile" by Mentor C at 390 px (and already has a yearless JEE Mains exam
// record, JEE_EXISTING_RECORD, as the Exams tab saves them), "admin" by a
// Blended Learning Admin, "noPassword" is recorded Filled without a password
// (no exam record), and "takeoverClear" already has a 2026 JEE Mains record
// holding a ciphertext (JEE_OLDER_CIPHERTEXT_RECORD) taken over without a
// password. The spec appends JEE form updates to them.
export const JEE_FORM_MENTEES = {
  mentor: { key: "K1", firstName: "Kiran", lastName: "Jee", gender: "Female", grade: 12, programId: 80 },
  mobile: { key: "K2", firstName: "Kunal", lastName: "Jee", gender: "Male", grade: 13, programId: 90 },
  admin: { key: "K3", firstName: "Lata", lastName: "Jee", gender: "Female", grade: 12, programId: 80 },
  noPassword: { key: "K4", firstName: "Kavita", lastName: "Jee", gender: "Female", grade: 12, programId: 80 },
  takeoverClear: { key: "K5", firstName: "Keshav", lastName: "Jee", gender: "Male", grade: 13, programId: 90 },
} as const satisfies Record<string, FixtureMentee>;
export const JEE_REMINDER_TEXT = "JEE Form Filling (Reminder)";
// The hidden key the app finds the reminder by (db-service 20261124142920),
// whatever its text.
export const JEE_REMINDER_KEY = "jee_form_reminder";
// Students for the JEE reminder spec (blended-learning-jee-reminder.spec.ts),
// seeded with no Mapping: the spec maps them to Mentor C, the push ones
// before the first push and the pushAgain ones after it, and ends those
// Mappings when it is done, so no other spec lists them. In each set the
// spec records "filled" as Filled and "notFilled" as Not filled, and leaves
// "notRecorded" alone. "raced" is recorded Filled and then given an open
// reminder, as a push that ran alongside that save would leave it.
export const JEE_REMINDER_MENTEES = {
  push: {
    filled: { key: "L1", firstName: "Leela", lastName: "Pushfilled", gender: "Female", grade: 12, programId: 80 },
    notFilled: { key: "L2", firstName: "Lalit", lastName: "Pushnotfilled", gender: "Male", grade: 12, programId: 80 },
    notRecorded: { key: "L3", firstName: "Lina", lastName: "Pushnotrecorded", gender: "Female", grade: 13, programId: 90 },
  },
  pushAgain: {
    filled: { key: "L4", firstName: "Lakshya", lastName: "Againfilled", gender: "Male", grade: 12, programId: 80 },
    notFilled: { key: "L5", firstName: "Lavanya", lastName: "Againnotfilled", gender: "Female", grade: 13, programId: 90 },
    notRecorded: { key: "L6", firstName: "Lokesh", lastName: "Againnotrecorded", gender: "Male", grade: 12, programId: 80 },
  },
  raced: { key: "L7", firstName: "Latika", lastName: "Raced", gender: "Female", grade: 12, programId: 80 },
} as const satisfies {
  push: Record<string, FixtureMentee>;
  pushAgain: Record<string, FixtureMentee>;
  raced: FixtureMentee;
};
// Synthetic only. The password is seeded to prove the card never reads,
// changes or shows it.
export const JEE_EXISTING_RECORD = { applicationNumber: "E2E-JEE-0002", password: "e2e-not-for-display" } as const;
// Synthetic only. Seeded on takeoverClear (2026) with ciphertext and no legacy
// plaintext to prove a takeover without a password clears it.
export const JEE_OLDER_CIPHERTEXT_RECORD = {
  examYear: 2026,
  applicationNumber: "E2E-JEE-2026-01",
  ciphertext: Buffer.from("e2e-old-registration-ciphertext").toString("base64"),
} as const;

export function screenerLink(mentee: { key: string }): string {
  return `https://forms.gle/e2e-screener-${mentee.key.toLowerCase()}`;
}

// Contact numbers on the `user` row (#444). Phones are 98765100 + the
// Student's seed index. Ira's WhatsApp differs and her parents' phones are
// seeded only to prove they are never shown; Rohan's WhatsApp equals his phone.
export const CONTACTS = {
  attemptLatest: { phone: "9876510000", whatsapp: "9123400001", fatherPhone: "9000000001", guardianPhone: "9000000002" },
  recent: { phone: "9876510005", whatsapp: "9876510005" },
} as const;

// Ira's history (#444), newest first by (occurred_on, id). The Attempt 10 days
// ago is inserted after the Conversation that day, so it sorts above it.
export const IRA_HISTORY = {
  attempt2: { daysAgo: 2, note: "Synthetic: no answer." },
  attempt10: { daysAgo: 10, note: "Synthetic: phone switched off." },
  conversation10: { daysAgo: 10, summary: "Synthetic: followed up on the mock test." },
  conversation20: {
    daysAgo: 20,
    summary: "Synthetic: talked through the JEE study plan.",
    notesText: "Synthetic: revise optics before Friday",
    actionItems: {
      done: "Synthetic: share the mock test schedule",
      open: "Synthetic: call the parent about hostel fees",
    },
    flags: {
      wellbeing: "Synthetic: seemed anxious before the mock test",
    },
    photoCount: 2,
  },
} as const;

// The admin Flags feed (#453). Both admin personas last saw the feed
// FLAGS_LAST_SEEN_HOURS_AGO hours ago. Flags are on Conversations older than
// each Mentee's latest entry, so no list, card or detail fact above changes.
// Newest first by (inserted_at, id), the fixture feed is:
//   Ira's Physics, then Emotional Well-being (inserted at seed)   new
//   Meera's Chemistry (Mentor A)                                  new
//   Tara's Maths (Mentor B)                                       new
//   — last seen —
//   Tara's Emotional Well-being (Mentor B)
//   Zoya's bulk flags 1–52 (Mentor A)
export const FLAGS_LAST_SEEN_HOURS_AGO = 72;
export const FEED_FLAGS = {
  meeraChemistry: { conversationDaysAgo: 45, insertedHoursAgo: 24, comment: "Synthetic: lost with organic chemistry" },
  taraMaths: { conversationDaysAgo: 35, insertedHoursAgo: 48, comment: "Synthetic: needs help with calculus" },
  taraWellbeing: { conversationDaysAgo: 40, insertedHoursAgo: 144, comment: "Synthetic: homesick at the hostel" },
} as const;
export const TARA_LINKS = {
  profileDoc: "https://docs.google.com/document/d/e2e-tara",
  screener: "https://forms.gle/e2e-tara",
} as const;
// Zoya's BULK_FLAG_CONVERSATIONS older Conversations each raised all four
// flags at once; Conversation c (1 = newest) was saved BULK_FLAGS_DAYS_AGO
// days and c hours ago. Bulk flag n (1 = newest) carries bulkFlagComment(n):
// within one Conversation the flags tie on inserted_at, so the order is by id,
// Maths (4c − 3), Chemistry, Physics, then Emotional Well-being (4c).
export const BULK_FLAG_CONVERSATIONS = 13;
export const BULK_FLAGS_DAYS_AGO = 10;
export function bulkFlagComment(n: number): string {
  return `Synthetic: bulk flag ${n}.`;
}

export function fullName(mentee: { firstName: string; lastName: string }): string {
  return `${mentee.firstName} ${mentee.lastName}`;
}

// The legacy last-contact date is a fixed past day, so it is always 30+ days
// ago.
// The `student.student_id` each fixture Student is seeded with.
export function programStudentId(mentee: { key: string }): string {
  return `E2E-BL-${mentee.key}`;
}

export const LEGACY_LAST_CONTACT_ON = "2026-06-14";

function previousAcademicYear(year: string): string {
  const [start, end] = year.split("-").map(Number);
  return `${start - 1}-${end - 1}`;
}

const IST_TODAY = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;

type Client = Pick<PoolClient, "query">;

async function mentorUserId(client: Client, email: string): Promise<number> {
  const result = await client.query<{ id: string }>(
    `SELECT COALESCE(permission.user_id, account.id) AS id
     FROM user_permission permission
     LEFT JOIN "user" account ON LOWER(account.email) = LOWER(permission.email)
     WHERE LOWER(permission.email) = LOWER($1)
     LIMIT 1`,
    [email]
  );
  if (!result.rows[0]?.id) throw new Error(`Blended Learning fixture Mentor ${email} is missing`);
  return Number(result.rows[0].id);
}

async function seedMentor(client: Client, mentor: { name: string; email: string }): Promise<number> {
  const result = await client.query<{ id: string }>(
    `WITH created AS (
       INSERT INTO "user" (email, first_name, last_name, role, inserted_at, updated_at)
       VALUES ($1, 'Synthetic', $3, 'blended_mentor', now(), now())
       RETURNING id
     ), permission AS (
       INSERT INTO user_permission
         (email, level, role, program_ids, school_codes, regions, full_name, read_only, user_id, revoked_at)
       SELECT $1, 1, 'blended_mentor', '{}'::int[], NULL, NULL, $2, false, created.id, NULL
       FROM created
     )
     SELECT id FROM created`,
    [mentor.email, mentor.name, mentor.name.replace(/^Synthetic /, "")]
  );
  return Number(result.rows[0].id);
}

type FixtureContact = { whatsapp?: string; fatherPhone?: string; guardianPhone?: string };

async function seedStudent(
  client: Client,
  mentee: FixtureMentee,
  index: number,
  contact: FixtureContact = {}
): Promise<number> {
  const result = await client.query<{ id: string }>(
    `WITH account AS (
       INSERT INTO "user" (email, first_name, last_name, gender, phone, whatsapp_phone, role, inserted_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $9, 'student', now(), now())
       RETURNING id
     ), grade_row AS (
       SELECT id FROM grade WHERE number = $6 ORDER BY id LIMIT 1
     ), enrollment AS (
       INSERT INTO enrollment_record (user_id, group_id, group_type, academic_year, is_current, inserted_at, updated_at)
       SELECT account.id, grade_row.id, 'grade', $7, true, now(), now() FROM account, grade_row
     )
     INSERT INTO student (student_id, user_id, grade_id, status, father_phone, guardian_phone, category, inserted_at, updated_at)
     SELECT $8, account.id, grade_row.id, 'active', $10, $11, $12, now(), now() FROM account, grade_row
     RETURNING id`,
    [
      `e2e-bl-${mentee.key.toLowerCase()}@test.local`,
      mentee.firstName,
      mentee.lastName,
      mentee.gender,
      `98765100${String(index).padStart(2, "0")}`,
      mentee.grade,
      CURRENT_ACADEMIC_YEAR,
      programStudentId(mentee),
      contact.whatsapp ?? null,
      contact.fatherPhone ?? null,
      contact.guardianPhone ?? null,
      mentee.category ?? null,
    ]
  );
  return Number(result.rows[0].id);
}

async function seedMapping(
  client: Client,
  mapping: {
    studentId: number;
    mentorUserId: number;
    programId: number;
    academicYear: string;
    startedDaysAgo: number;
    endedDaysAgo?: number;
  }
) {
  await client.query(
    `INSERT INTO blended_learning_mentor_mentee_mappings
       (student_id, mentor_user_id, program_id, academic_year, started_at, assignment_source,
        ended_at, ended_by_email, end_source, end_reason)
     VALUES ($1, $2, $3, $4, now() - make_interval(days => $5), 'e2e_fixture',
       CASE WHEN $6::int IS NULL THEN NULL ELSE now() - make_interval(days => $6::int) END,
       CASE WHEN $6::int IS NULL THEN NULL ELSE 'e2e-fixture@example.com' END,
       CASE WHEN $6::int IS NULL THEN NULL ELSE 'e2e_fixture' END,
       CASE WHEN $6::int IS NULL THEN NULL ELSE 'reassigned' END)`,
    [
      mapping.studentId,
      mapping.mentorUserId,
      mapping.programId,
      mapping.academicYear,
      mapping.startedDaysAgo,
      mapping.endedDaysAgo ?? null,
    ]
  );
}

async function seedEntry(
  client: Client,
  entry: {
    kind: "conversation" | "attempt";
    studentId: number;
    mentorUserId: number;
    programId: number;
    daysAgo: number;
    summary?: string;
    note?: string;
    mode?: "call" | "in_person";
    spokeWith?: "student" | "parent_or_sibling" | "both";
    durationMinutes?: number;
    notesHtml?: string;
    callRecordingS3Key?: string;
    transcriptS3Key?: string;
  }
): Promise<number> {
  const conversation = entry.kind === "conversation";
  const result = await client.query<{ id: string }>(
    `INSERT INTO blended_learning_conversations
       (student_id, program_id, academic_year, mentor_user_id, logged_by_email, kind, occurred_on,
        mode, spoke_with, duration_minutes, summary, attempt_note, notes_html,
        call_recording_s3_key, transcript_s3_key)
     VALUES ($1, $2, $3, $4, $5, $6, ${IST_TODAY} - $7::int, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING id`,
    [
      entry.studentId,
      entry.programId,
      CURRENT_ACADEMIC_YEAR,
      entry.mentorUserId,
      BLENDED_MENTOR_A.email,
      entry.kind,
      entry.daysAgo,
      conversation ? entry.mode ?? "call" : null,
      conversation ? entry.spokeWith ?? "student" : null,
      conversation ? entry.durationMinutes ?? 25 : null,
      conversation ? entry.summary ?? "Synthetic summary only." : null,
      conversation ? null : entry.note ?? "Synthetic: no answer.",
      entry.notesHtml ?? null,
      entry.callRecordingS3Key ?? null,
      entry.transcriptS3Key ?? null,
    ]
  );
  return Number(result.rows[0].id);
}

// Ira's older Conversation (#444): Action Items (one ticked done by the
// Conversation 10 days ago), two Mentor Flags and two photo rows. Photos are
// rows only; no object exists in S3.
async function seedIraAttachments(
  client: Client,
  ids: { studentId: number; conversation20: number; conversation10: number }
) {
  const { actionItems, flags, photoCount } = IRA_HISTORY.conversation20;
  await client.query(
    `INSERT INTO blended_learning_action_items
       (conversation_id, student_id, position, text, owner, status,
        completed_by_conversation_id, completed_at, completed_by_email)
     VALUES
       ($1, $2, 1, $3, 'mentor', 'done', $4, now(), $6),
       ($1, $2, 2, $5, 'mentor', 'open', NULL, NULL, NULL)`,
    [ids.conversation20, ids.studentId, actionItems.done, ids.conversation10, actionItems.open, BLENDED_MENTOR_A.email]
  );
  await client.query(
    `INSERT INTO blended_learning_mentor_flags (conversation_id, student_id, recipient, comment, raised_by_email)
     VALUES ($1, $2, 'emotional_wellbeing', $3, $4), ($1, $2, 'physics', NULL, $4)`,
    [ids.conversation20, ids.studentId, flags.wellbeing, BLENDED_MENTOR_A.email]
  );
  for (let position = 1; position <= photoCount; position++) {
    await client.query(
      `INSERT INTO blended_learning_conversation_photos (conversation_id, s3_key, content_type, byte_size, position)
       VALUES ($1, $2, 'image/jpeg', 1024, $3)`,
      [ids.conversation20, `lms-documents/blended-learning/photos/${ids.studentId}/fixture-${position}.jpg`, position]
    );
  }
}

// A Conversation that agreed EARLIER_ACTION_ITEMS, and the later one that
// ticked `done`. Rows are inserted in final form (they are append-only).
async function seedEarlierActionItems(
  client: Client,
  mentee: { studentId: number; mentorUserId: number; programId: number }
) {
  const agreedId = await seedEntry(client, {
    ...mentee,
    kind: "conversation",
    daysAgo: ACTION_ITEMS_AGREED_DAYS_AGO,
    summary: "Synthetic: agreed the revision plan.",
  });
  const doneById = await seedEntry(client, {
    ...mentee,
    kind: "conversation",
    daysAgo: ACTION_ITEMS_DONE_DAYS_AGO,
    summary: "Synthetic: checked in on the plan.",
  });
  const { toTick, stayOpen, done } = EARLIER_ACTION_ITEMS;
  await client.query(
    `INSERT INTO blended_learning_action_items
       (conversation_id, student_id, position, text, owner, status,
        completed_by_conversation_id, completed_at, completed_by_email)
     VALUES
       ($1, $2, 1, $3, $4, 'open', NULL, NULL, NULL),
       ($1, $2, 2, $5, $6, 'open', NULL, NULL, NULL),
       ($1, $2, 3, $7, $8, 'done', $9, now(), $10)`,
    [
      agreedId,
      mentee.studentId,
      toTick.text,
      toTick.owner,
      stayOpen.text,
      stayOpen.owner,
      done.text,
      done.owner,
      doneById,
      BLENDED_MENTOR_C.email,
    ]
  );
}

async function seedDraft(
  client: Client,
  draft: { studentId: number; mentorUserId: number; programId: number; state: "ready" | "failed" }
) {
  const ready = draft.state === "ready";
  await client.query(
    `INSERT INTO blended_learning_conversation_drafts
       (student_id, program_id, academic_year, mentor_user_id, created_by_email, state,
        call_recording_s3_key, recording_content_type,
        transcript_s3_key, draft_summary, prompt_version, model_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'audio/mpeg', $8, $9, $10, $11)`,
    [
      draft.studentId,
      draft.programId,
      CURRENT_ACADEMIC_YEAR,
      draft.mentorUserId,
      BLENDED_MENTOR_A.email,
      draft.state,
      `lms-documents/blended-learning/recordings/${draft.studentId}/00000000-0000-4000-8000-000000000000.mp3`,
      ready ? `lms-documents/blended-learning/transcripts/${draft.studentId}/fixture.json` : null,
      ready ? "Synthetic drafted summary." : null,
      ready ? "fixture-v1" : null,
      ready ? "fixture-model" : null,
    ]
  );
}

async function seedFlag(
  client: Client,
  flag: { conversationId: number; studentId: number; recipient: string; comment: string; raisedBy: string },
  insertedAgo: { days?: number; hours: number }
) {
  await client.query(
    `INSERT INTO blended_learning_mentor_flags (conversation_id, student_id, recipient, comment, raised_by_email, inserted_at)
     VALUES ($1, $2, $3, $4, $5, now() - make_interval(days => $6, hours => $7))`,
    [
      flag.conversationId,
      flag.studentId,
      flag.recipient,
      flag.comment,
      flag.raisedBy,
      insertedAgo.days ?? 0,
      insertedAgo.hours,
    ]
  );
}

// The Flags feed fixture (#453): see FEED_FLAGS and the bulk flags above.
async function seedFeedFlags(
  client: Client,
  ids: Record<string, number>,
  mentors: { mentorA: number; mentorB: number }
) {
  const { thirtyDays: meera, twentyNineDays: zoya } = MENTEES;
  const tara = OTHER_STUDENTS.mentorB;
  const flagged = async (
    mentee: FixtureMentee,
    mentor: { userId: number; email: string },
    flag: { conversationDaysAgo: number; insertedHoursAgo: number; comment: string },
    recipient: string
  ) => {
    const studentId = ids[mentee.key];
    const conversationId = await seedEntry(client, {
      kind: "conversation",
      studentId,
      mentorUserId: mentor.userId,
      programId: mentee.programId,
      daysAgo: flag.conversationDaysAgo,
    });
    await seedFlag(
      client,
      { conversationId, studentId, recipient, comment: flag.comment, raisedBy: mentor.email },
      { hours: flag.insertedHoursAgo }
    );
  };
  const mentorA = { userId: mentors.mentorA, email: BLENDED_MENTOR_A.email };
  const mentorB = { userId: mentors.mentorB, email: BLENDED_MENTOR_B.email };
  await flagged(meera, mentorA, FEED_FLAGS.meeraChemistry, "chemistry");
  await flagged(DROPOUT_MENTEE, mentorA, DROPOUT_FLAG, "maths");
  await flagged(tara, mentorB, FEED_FLAGS.taraMaths, "maths");
  await flagged(tara, mentorB, FEED_FLAGS.taraWellbeing, "emotional_wellbeing");

  const zoyaId = ids[zoya.key];
  for (let c = 1; c <= BULK_FLAG_CONVERSATIONS; c++) {
    const conversationId = await seedEntry(client, {
      kind: "conversation",
      studentId: zoyaId,
      mentorUserId: mentors.mentorA,
      programId: zoya.programId,
      daysAgo: 40 + c,
    });
    // Inserted in this order, so ids ascend and the feed reads Maths first.
    for (const [recipient, n] of [
      ["emotional_wellbeing", 4 * c],
      ["physics", 4 * c - 1],
      ["chemistry", 4 * c - 2],
      ["maths", 4 * c - 3],
    ] as const) {
      await seedFlag(
        client,
        { conversationId, studentId: zoyaId, recipient, comment: bulkFlagComment(n), raisedBy: mentorA.email },
        { days: BULK_FLAGS_DAYS_AGO, hours: c }
      );
    }
  }

  for (const admin of ["e2e-blended-admin@test.local", "e2e-blended-admin-read-only@test.local"]) {
    await client.query(
      `INSERT INTO blended_learning_flag_views (viewer_email, last_seen_at)
       SELECT permission.email, now() - make_interval(hours => $2)
       FROM user_permission permission WHERE LOWER(permission.email) = LOWER($1)`,
      [admin, FLAGS_LAST_SEEN_HOURS_AGO]
    );
  }
}

// The JEE form Mentees' Mappings, their open "JEE Form Filling (Reminder)"
// (pushed as a Common Action Item to these Students only, holding the
// reminder's key as the db-service migration gives it) and the mobile
// Mentee's yearless JEE Mains record.
async function seedJeeForm(client: Client, studentIds: number[], mentorC: number) {
  const mentees = Object.values(JEE_FORM_MENTEES);
  for (const [index, mentee] of mentees.entries()) {
    await seedMapping(client, {
      studentId: studentIds[index],
      mentorUserId: mentorC,
      programId: mentee.programId,
      academicYear: CURRENT_ACADEMIC_YEAR,
      startedDaysAgo: 90,
    });
  }
  const common = await client.query<{ id: string }>(
    `INSERT INTO blended_learning_common_action_items (text, owner, target_kind, target_student_ids, created_by_email, key)
     VALUES ($1, 'student', 'students', $2::text[], 'e2e-blended-admin@test.local', $3)
     RETURNING id`,
    [JEE_REMINDER_TEXT, mentees.map(programStudentId), JEE_REMINDER_KEY]
  );
  await client.query(
    `INSERT INTO blended_learning_action_items (common_action_item_id, student_id, position, text, owner)
     SELECT $1, student_id, 1, $3, 'student' FROM unnest($2::bigint[]) AS student_id`,
    [common.rows[0].id, studentIds, JEE_REMINDER_TEXT]
  );
  await client.query(
    `INSERT INTO student_exam_record (student_id, exam_id, application_number, application_password, inserted_at, updated_at)
     SELECT $1, exam.id, $2, $3, now(), now() FROM exam WHERE exam.name = 'JEE Mains'`,
    [studentIds[mentees.indexOf(JEE_FORM_MENTEES.mobile)], JEE_EXISTING_RECORD.applicationNumber, JEE_EXISTING_RECORD.password]
  );
  await client.query(
    `INSERT INTO student_exam_record
       (student_id, exam_id, exam_year, application_number, application_password_ciphertext, inserted_at, updated_at)
     SELECT $1, exam.id, $2, $3, $4, now(), now() FROM exam WHERE exam.name = 'JEE Mains'`,
    [
      studentIds[mentees.indexOf(JEE_FORM_MENTEES.takeoverClear)],
      JEE_OLDER_CIPHERTEXT_RECORD.examYear,
      JEE_OLDER_CIPHERTEXT_RECORD.applicationNumber,
      JEE_OLDER_CIPHERTEXT_RECORD.ciphertext,
    ]
  );
}

export async function seedBlendedLearningFixtures(client: Client): Promise<void> {
  const mentorA = await mentorUserId(client, BLENDED_MENTOR_A.email);
  const mentorB = await seedMentor(client, BLENDED_MENTOR_B);
  const mentorC = await seedMentor(client, BLENDED_MENTOR_C);
  const mentorD = await seedMentor(client, BLENDED_MENTOR_D);
  const supervisor = await seedMentor(client, BLENDED_SUPERVISOR);

  const ids: Record<string, number> = {};
  const contacts: Record<string, FixtureContact> = {
    [MENTEES.attemptLatest.key]: CONTACTS.attemptLatest,
    [MENTEES.recent.key]: CONTACTS.recent,
  };
  const loggingMentees = [
    ...Object.values(LOGGING_MENTEES).flatMap((set) => Object.values(set)),
    ...Object.values(ACTION_ITEM_MENTEES),
    ...Object.values(FLAG_MENTEES),
    ...Object.values(DRAFT_REVIEW_MENTEES),
    ...Object.values(LEGACY_CONVERSATION_MENTEES),
  ];
  const manageMentees = Object.values(MANAGE_MENTEES);
  // Seeded last, so every earlier Student keeps its phone number.
  const screenerMentees = [
    ...Object.values(SCREENER_MENTEES).flatMap((set) => Object.values(set)),
    SCREENER_RACE_MENTEE,
  ];
  // Seeded after the Screener Mentees for the same reason.
  const jeeFormMentees = Object.values(JEE_FORM_MENTEES);
  // Seeded last for the same reason, with no Mapping (the spec maps them).
  const jeeReminderMentees = [
    ...Object.values(JEE_REMINDER_MENTEES.push),
    ...Object.values(JEE_REMINDER_MENTEES.pushAgain),
    JEE_REMINDER_MENTEES.raced,
  ];
  for (const [index, mentee] of [
    ...Object.values(MENTEES),
    ...Object.values(OTHER_STUDENTS),
    ...loggingMentees,
    ...manageMentees,
    ...screenerMentees,
    DROPOUT_MENTEE,
    SUPERVISOR_MENTEE,
    ...jeeFormMentees,
    ...jeeReminderMentees,
  ].entries()) {
    ids[mentee.key] = await seedStudent(client, mentee, index, contacts[mentee.key]);
  }
  await client.query(`UPDATE student SET status = 'dropout' WHERE id = $1`, [ids[DROPOUT_MENTEE.key]]);
  // Kabir has no status at all, as most mapped Students in production do; a
  // NULL status must stay in Blended Learning.
  await client.query(`UPDATE student SET status = NULL WHERE id = $1`, [ids[MENTEES.neverContacted.key]]);

  for (const mentee of [...Object.values(MENTEES), DROPOUT_MENTEE]) {
    await seedMapping(client, {
      studentId: ids[mentee.key],
      mentorUserId: mentorA,
      programId: mentee.programId,
      academicYear: CURRENT_ACADEMIC_YEAR,
      startedDaysAgo: 90,
    });
  }
  const { reassignedToB, mentorB: mentorBStudent, previousYear } = OTHER_STUDENTS;
  await seedMapping(client, {
    studentId: ids[reassignedToB.key],
    mentorUserId: mentorA,
    programId: reassignedToB.programId,
    academicYear: CURRENT_ACADEMIC_YEAR,
    startedDaysAgo: 90,
    endedDaysAgo: 20,
  });
  for (const student of [reassignedToB, mentorBStudent]) {
    await seedMapping(client, {
      studentId: ids[student.key],
      mentorUserId: mentorB,
      programId: student.programId,
      academicYear: CURRENT_ACADEMIC_YEAR,
      startedDaysAgo: 20,
    });
  }
  await seedMapping(client, {
    studentId: ids[previousYear.key],
    mentorUserId: mentorA,
    programId: previousYear.programId,
    academicYear: previousAcademicYear(CURRENT_ACADEMIC_YEAR),
    startedDaysAgo: 400,
  });

  for (const mentee of loggingMentees) {
    await seedMapping(client, {
      studentId: ids[mentee.key],
      mentorUserId: mentorC,
      programId: mentee.programId,
      academicYear: CURRENT_ACADEMIC_YEAR,
      startedDaysAgo: 90,
    });
  }
  for (const mentee of screenerMentees) {
    await seedMapping(client, {
      studentId: ids[mentee.key],
      mentorUserId: mentorC,
      programId: mentee.programId,
      academicYear: CURRENT_ACADEMIC_YEAR,
      startedDaysAgo: 90,
    });
  }
  await seedJeeForm(client, jeeFormMentees.map((mentee) => ids[mentee.key]), mentorC);
  for (const withLink of [...Object.values(SCREENER_MENTEES).map((set) => set.withLink), SCREENER_RACE_MENTEE]) {
    await client.query(`INSERT INTO blended_learning_student_links (student_id, screener_url) VALUES ($1, $2)`, [
      ids[withLink.key],
      screenerLink(withLink),
    ]);
  }
  for (const mentee of [MANAGE_MENTEES.first, MANAGE_MENTEES.second]) {
    await seedMapping(client, {
      studentId: ids[mentee.key],
      mentorUserId: mentorD,
      programId: mentee.programId,
      academicYear: CURRENT_ACADEMIC_YEAR,
      startedDaysAgo: 90,
    });
  }
  for (const { attempt } of Object.values(LOGGING_MENTEES)) {
    await seedEntry(client, {
      kind: "conversation",
      studentId: ids[attempt.key],
      mentorUserId: mentorC,
      programId: attempt.programId,
      daysAgo: LOGGING_LAST_CONVERSATION_DAYS_AGO,
      summary: LOGGING_LAST_CONVERSATION_SUMMARY,
    });
  }

  for (const mentee of Object.values(ACTION_ITEM_MENTEES)) {
    await seedEarlierActionItems(client, {
      studentId: ids[mentee.key],
      mentorUserId: mentorC,
      programId: mentee.programId,
    });
  }

  const entry = (key: string, programId: number, kind: "conversation" | "attempt", daysAgo: number) =>
    seedEntry(client, { kind, studentId: ids[key], mentorUserId: mentorA, programId, daysAgo });
  const { attemptLatest, neverContacted, thirtyDays, legacy, twentyNineDays, recent } = MENTEES;
  // Last Contact 10 days ago; the Attempt 2 days ago is the latest entry.
  const ira = { studentId: ids[attemptLatest.key], mentorUserId: mentorA, programId: attemptLatest.programId };
  const { conversation20, conversation10, attempt10, attempt2 } = IRA_HISTORY;
  const conversation20Id = await seedEntry(client, {
    ...ira,
    kind: "conversation",
    daysAgo: conversation20.daysAgo,
    summary: conversation20.summary,
    mode: "in_person",
    spokeWith: "parent_or_sibling",
    durationMinutes: 40,
    notesHtml: `<h3>Study plan</h3><ul><li>${conversation20.notesText}</li></ul>`,
    // Saved with a Call Recording and its transcript (#454): keys only, no
    // object exists in S3.
    callRecordingS3Key: `lms-documents/blended-learning/recordings/${ira.studentId}/00000000-0000-4000-8000-000000000454.mp3`,
    transcriptS3Key: "lms-documents/blended-learning/transcripts/00000000-0000-4000-8000-000000000454.json",
  });
  const conversation10Id = await seedEntry(client, {
    ...ira,
    kind: "conversation",
    daysAgo: conversation10.daysAgo,
    summary: conversation10.summary,
  });
  await seedEntry(client, { ...ira, kind: "attempt", daysAgo: attempt10.daysAgo, note: attempt10.note });
  await seedEntry(client, { ...ira, kind: "attempt", daysAgo: attempt2.daysAgo, note: attempt2.note });
  await seedIraAttachments(client, {
    studentId: ira.studentId,
    conversation20: conversation20Id,
    conversation10: conversation10Id,
  });
  await entry(thirtyDays.key, thirtyDays.programId, "conversation", 30);
  await entry(twentyNineDays.key, twentyNineDays.programId, "conversation", 29);
  await entry(recent.key, recent.programId, "conversation", 3);

  // A ready draft must not count as contact; a failed one shows no chip.
  await seedDraft(client, {
    studentId: ids[neverContacted.key],
    mentorUserId: mentorA,
    programId: neverContacted.programId,
    state: "ready",
  });
  await seedDraft(client, {
    studentId: ids[recent.key],
    mentorUserId: mentorA,
    programId: recent.programId,
    state: "failed",
  });

  await client.query(
    `INSERT INTO blended_learning_student_links
       (student_id, profile_doc_url, screener_url, legacy_last_contact_on)
     VALUES
       ($1, 'https://docs.google.com/document/d/e2e-legacy', 'https://forms.gle/e2e-legacy', $4::date),
       ($2, 'https://docs.google.com/document/d/e2e-thirty', NULL, NULL),
       ($3, 'https://docs.google.com/document/d/e2e-recent', 'https://forms.gle/e2e-recent', NULL),
       ($5, $6, $7, NULL)`,
    [
      ids[legacy.key],
      ids[thirtyDays.key],
      ids[recent.key],
      LEGACY_LAST_CONTACT_ON,
      ids[mentorBStudent.key],
      TARA_LINKS.profileDoc,
      TARA_LINKS.screener,
    ]
  );

  for (const mentee of Object.values(LEGACY_CONVERSATION_MENTEES)) {
    await client.query(
      `INSERT INTO blended_learning_student_links
         (student_id, profile_doc_url, legacy_last_contact_on, legacy_conversation_summary)
       VALUES ($1, $2, $3::date, $4)`,
      [
        ids[mentee.key],
        LEGACY_CONVERSATION.profileDocUrl(mentee.key),
        LEGACY_CONVERSATION.occurredOn,
        LEGACY_CONVERSATION.summary,
      ]
    );
    await client.query(
      `INSERT INTO blended_learning_action_items (student_id, from_profile_doc, position, owner, text)
       SELECT $1, true, item.position, item.owner, item.text
       FROM jsonb_to_recordset($2::jsonb) AS item(position int, owner text, text text)`,
      [
        ids[mentee.key],
        JSON.stringify(LEGACY_CONVERSATION.actionItems.map((item, index) => ({ ...item, position: index + 1 }))),
      ]
    );
  }

  await seedFeedFlags(client, ids, { mentorA, mentorB });
  await seedSupervisions(client, { supervisor, mentorA, mentorB, ownMentee: ids[SUPERVISOR_MENTEE.key] });
}

// The supervisor's own Mapping, their running Supervision of Mentor B and an
// ended one of Mentor A.
async function seedSupervisions(
  client: Client,
  people: { supervisor: number; mentorA: number; mentorB: number; ownMentee: number }
) {
  await seedMapping(client, {
    studentId: people.ownMentee,
    mentorUserId: people.supervisor,
    programId: SUPERVISOR_MENTEE.programId,
    academicYear: CURRENT_ACADEMIC_YEAR,
    startedDaysAgo: 90,
  });
  await client.query(
    `INSERT INTO blended_learning_mentor_supervisions
       (supervisor_user_id, mentor_user_id, academic_year, started_at, assignment_source,
        ended_at, ended_by_email, end_source, end_reason)
     VALUES
       ($1, $2, $4, now() - interval '30 days', 'e2e_fixture', NULL, NULL, NULL, NULL),
       ($1, $3, $4, now() - interval '60 days', 'e2e_fixture', now() - interval '31 days', 'e2e-fixture@example.com', 'e2e_fixture', 'team_changed')`,
    [people.supervisor, people.mentorB, people.mentorA, CURRENT_ACADEMIC_YEAR]
  );
}
