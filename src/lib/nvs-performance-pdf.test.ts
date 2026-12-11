import { beforeEach, describe, expect, it, vi } from "vitest";

import { downloadStudentReportPdf } from "./nvs-performance-pdf";
import type { NvsStudentReport, NvsStudentReportSitting, NvsStudentReportSubjectRow } from "./nvs-performance-rules";

const { saveBlob } = vi.hoisted(() => ({ saveBlob: vi.fn() }));
vi.mock("@/lib/file-download", () => ({ saveBlob }));

const MONTHS = [
  "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
  "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
  "2027-01", "2027-02", "2027-03", "2027-04",
];

function makeSitting(month: string, overrides: Partial<NvsStudentReportSitting> = {}): NvsStudentReportSitting {
  return {
    month,
    paperKey: `paper-${month}`,
    attempted: true,
    submitted: true,
    marks: 120,
    maxMarks: 300,
    student: { score: 0.4, accuracy: 0.6, attemptRate: 0.75, timeSpent: 6000 },
    class: { score: 0.35, accuracy: 0.55, attemptRate: 0.7, timeSpent: 6600 },
    change: 5,
    belowClassAverage: false,
    struggled: false,
    under90: false,
    ...overrides,
  };
}

function makeReport(overrides: {
  name?: string;
  seriesLabel?: string;
  struggling?: boolean;
  sittings?: NvsStudentReportSitting[];
  subjects?: NvsStudentReportSubjectRow[];
} = {}): NvsStudentReport {
  const sittings = overrides.sittings ?? [
    makeSitting("2026-11", {
      marks: -3,
      student: { score: -0.01, accuracy: 0.1, attemptRate: 0.2, timeSpent: 2700 },
      class: { score: 0.25, accuracy: 0.45, attemptRate: 0.65, timeSpent: 7200 },
      change: -41,
      belowClassAverage: true,
      struggled: true,
      under90: true,
      submitted: false,
    }),
    makeSitting("2026-10", {
      marks: 120,
      student: { score: 0.4, accuracy: 0.65, attemptRate: 0.8, timeSpent: 7500 },
      class: { score: 0.3, accuracy: 0.5, attemptRate: 0.7, timeSpent: 7200 },
      change: null,
    }),
    makeSitting("2026-09", {
      attempted: false,
      submitted: false,
      marks: null,
      maxMarks: null,
      student: { score: null, accuracy: null, attemptRate: null, timeSpent: null },
      class: { score: 0.28, accuracy: 0.48, attemptRate: 0.68, timeSpent: 6900 },
      change: null,
    }),
  ];

  const subjects = overrides.subjects ?? [
    {
      subject: "MentalAbility",
      cells: sittings.map((sitting, index) => ({
        month: sitting.month,
        state: sitting.attempted ? ("score" as const) : ("not_attempted" as const),
        score: sitting.attempted ? (index === 0 ? 0.15 : 0.5) : null,
        classAverage: 0.35,
        belowClassAverage: sitting.attempted && index === 0,
        change: sitting.attempted && index === 0 ? -35 : null,
      })),
    },
    {
      subject: "SocialScience",
      cells: sittings.map((sitting) => ({
        month: sitting.month,
        state: sitting.attempted ? ("score" as const) : ("blank" as const),
        score: sitting.attempted ? 0.45 : null,
        classAverage: 0.4,
        belowClassAverage: false,
        change: null,
      })),
    },
  ];

  return {
    row: {
      key: "u1|g12-jee",
      userId: "u1",
      name: overrides.name ?? "Asha Bose",
      studentId: "NVS1001",
      grade: 12,
      examPreparingFor: "Engineering",
      seriesKey: "g12-jee",
      seriesLabel: overrides.seriesLabel ?? "Grade 12 · JEE",
      seriesGrade: 12,
      cells: sittings.map((sitting) => ({
        month: sitting.month,
        state: sitting.attempted ? ("score" as const) : ("not_attempted" as const),
        score: sitting.student.score,
        struggled: sitting.struggled,
      })),
      direction: "declining",
      struggling: overrides.struggling ?? true,
      struggledMonths: ["2026-11"],
    },
    otherSeries: [],
    tiles: {
      attempted: sittings.filter((sitting) => sitting.attempted).length,
      held: sittings.length,
      classAttemptedShare: 0.85,
      student: { score: 0.2, accuracy: 0.4, attemptRate: 0.5, timeSpent: 5100 },
      class: { score: 0.28, accuracy: 0.48, attemptRate: 0.68, timeSpent: 7100 },
    },
    sittings,
    subjects,
  };
}

async function generatePdf(
  report: NvsStudentReport,
  context = { schoolName: "JNV Bhopal", now: new Date("2026-11-30T19:00:00.000Z") },
): Promise<{ blob: Blob; filename: string; pdf: string }> {
  saveBlob.mockReset();
  await downloadStudentReportPdf(report, context);
  expect(saveBlob).toHaveBeenCalledTimes(1);
  const [blob, filename] = saveBlob.mock.calls[0] as [Blob, string];
  const pdf = new TextDecoder("latin1").decode(new Uint8Array(await blob.arrayBuffer()));
  return { blob, filename, pdf };
}

describe("downloadStudentReportPdf", () => {
  beforeEach(() => {
    saveBlob.mockReset();
  });

  it("writes a valid PDF with sanitized filename, IST header, screen RGB colors, colored Notes pills, and spaced subjects", async () => {
    const { blob, filename, pdf } = await generatePdf(makeReport());
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("application/pdf");
    expect(filename).toBe("Asha Bose-Grade 12 · JEE.pdf");
    expect(pdf.startsWith("%PDF-")).toBe(true);

    // Header school name and IST date (2026-11-30T19:00Z = 1 December 2026 IST)
    expect(pdf).toContain("(JNV Bhopal)");
    expect(pdf).toContain("Generated 1 December 2026)");

    // Screen palette operators (#ad2f2f red, #8c5a1d amber, #685851 muted)
    expect(pdf).toContain("0.678 0.184 0.184 rg");
    expect(pdf).toContain("0.549 0.353 0.114 rg");
    expect(pdf).toContain("0.408 0.345 0.318 rg");

    // Colored Notes & header pills (danger, warning, default fills + pill labels)
    expect(pdf).toContain("0.97 0.93 0.93 rg");
    expect(pdf).toContain("0.96 0.95 0.93 rg");
    expect(pdf).toContain("0.95 0.96 0.96 rg");
    for (const label of ["Struggling", "Struggled", "Under 90 min", "Not submitted", "Not attempted"]) {
      expect(pdf).toContain(`(${label})`);
    }

    // Standard-font ASCII minus and spaced camelCase subject names
    expect(pdf).toContain("(-3 / 300)");
    expect(pdf).toContain("(-1%)");
    expect(pdf).toContain("(Mental Ability)");
    expect(pdf).toContain("(Social Science)");

    // 3 sittings use full `Class ` chart labels without the compact legend
    expect(pdf).toContain("(Class 25%)");
    expect(pdf).not.toContain("Top: student");
  });

  it("sanitizes unsafe filename characters", async () => {
    const { filename } = await generatePdf(makeReport({ name: "Asha / Bose: 1", seriesLabel: "Grade 12? *JEE*" }));
    expect(filename).toBe("Asha - Bose- 1-Grade 12- -JEE-.pdf");
  });

  it("switches charts to compact mode for 8–12 sittings and strides labels cleanly for 16 sittings", async () => {
    for (const count of [8, 12]) {
      const sittings = MONTHS.slice(0, count).reverse().map((month) => makeSitting(month));
      const { pdf } = await generatePdf(makeReport({ sittings, struggling: false }));
      expect(pdf.match(/Top: student/g)).toHaveLength(4);
      expect(pdf).not.toMatch(/\(Class \d+%\)/);
      expect(pdf).toContain("(Aug)");
    }

    const sixteen = MONTHS.slice(0, 16).reverse().map((month) => makeSitting(month));
    const { pdf } = await generatePdf(makeReport({ sittings: sixteen, struggling: false }));
    expect(pdf.match(/Top: student/g)).toHaveLength(4);
    // Strided charts (stride=2) include even index 4 (May) on all 4 charts + 2 table headers = 6,
    // and skip odd index 5 (Jun) on all 4 charts (only the 2 table headers remain).
    expect((pdf.match(/\(May\) Tj/g) ?? []).length).toBe(6);
    expect((pdf.match(/\(Jun\) Tj/g) ?? []).length).toBe(2);
  });

  it("handles an empty subjects list gracefully", async () => {
    const { pdf } = await generatePdf(makeReport({ subjects: [] }));
    expect(pdf).toContain("(No subject results for this student on this paper.)");
  });

  it("repeats table headers across page breaks when subjects span multiple pages", async () => {
    const sittings = [makeSitting("2026-11"), makeSitting("2026-10")];
    const subjects: NvsStudentReportSubjectRow[] = Array.from({ length: 28 }, (_, index) => ({
      subject: `SubjectArea${index + 1}`,
      cells: sittings.map((sitting) => ({
        month: sitting.month,
        state: "score" as const,
        score: 0.45,
        classAverage: 0.5,
        belowClassAverage: true,
        change: -5,
      })),
    }));

    const { pdf } = await generatePdf(makeReport({ sittings, subjects }));
    const pages = pdf.match(/\/Type \/Page\b/g) ?? [];
    expect(pages.length).toBeGreaterThanOrEqual(2);
    // The "Subject" header repeats on every continuation page
    expect((pdf.match(/\(Subject\) Tj/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
