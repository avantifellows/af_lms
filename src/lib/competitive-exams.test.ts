import { describe, it, expect } from "vitest";
import {
  DB_EARLIEST_EXAM_YEAR,
  LATEST_EXAM_YEAR,
  defaultExamYear,
  examYearOptions,
  examYearRange,
  isAllowedExamYear,
  isDbServiceExamYear,
} from "./competitive-exams";

describe("exam year bounds (S2)", () => {
  it("caps the maximum at min(LATEST_EXAM_YEAR + 1, current UTC year + 1)", () => {
    const dec2026Utc = new Date("2026-12-31T23:59:59Z");
    expect(examYearRange(dec2026Utc)).toEqual({ min: 2026, max: 2027 });
    expect(examYearOptions(dec2026Utc)).toEqual([2026, 2027]);
    expect(isAllowedExamYear(2027, dec2026Utc)).toBe(true);
    expect(isAllowedExamYear(2028, dec2026Utc)).toBe(false);
    expect(defaultExamYear(dec2026Utc)).toBe(LATEST_EXAM_YEAR);

    const jan2027Utc = new Date("2027-01-01T00:00:00Z");
    expect(examYearRange(jan2027Utc)).toEqual({ min: 2026, max: 2028 });
    expect(examYearOptions(jan2027Utc)).toEqual([2026, 2027, 2028]);
    expect(isAllowedExamYear(2028, jan2027Utc)).toBe(true);
    expect(isAllowedExamYear(2029, jan2027Utc)).toBe(false);

    // Later years still stay capped at LATEST_EXAM_YEAR + 1
    const mid2030Utc = new Date("2030-06-01T00:00:00Z");
    expect(examYearRange(mid2030Utc)).toEqual({ min: 2026, max: LATEST_EXAM_YEAR + 1 });
  });

  it("matches db-service bounds (1990 .. UTC year + 1) for isDbServiceExamYear", () => {
    const dec2026Utc = new Date("2026-12-01T00:00:00Z");
    expect(isDbServiceExamYear(DB_EARLIEST_EXAM_YEAR, dec2026Utc)).toBe(true);
    expect(isDbServiceExamYear(DB_EARLIEST_EXAM_YEAR - 1, dec2026Utc)).toBe(false);
    expect(isDbServiceExamYear(2025, dec2026Utc)).toBe(true);
    expect(isDbServiceExamYear(2027, dec2026Utc)).toBe(true);
    expect(isDbServiceExamYear(2028, dec2026Utc)).toBe(false);
  });
});
