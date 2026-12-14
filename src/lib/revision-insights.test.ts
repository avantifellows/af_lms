import { describe, expect, it } from "vitest";
import { minAttempts, revisionInsights } from "./revision-insights";
import type { QuestionStat } from "@/types/question-analytics";

const N = 48;

function q(position: number, overrides: Partial<QuestionStat>): QuestionStat {
  const correct = overrides.correct ?? 0;
  const incorrect = overrides.incorrect ?? 0;
  return {
    question_id: `q${position}`,
    cms_question_id: null,
    position,
    difficulty: "medium",
    subject: "Physics",
    chapter_id: null,
    chapter_name: `Chapter ${position + 1}`,
    priority: "Medium",
    question_type: "single-choice",
    topics: [],
    responses: N,
    attempted: correct + incorrect,
    correct,
    incorrect,
    skipped: N - correct - incorrect,
    avg_time_seconds: 60,
    ...overrides,
  };
}

const lines = (questions: QuestionStat[], key: string) =>
  revisionInsights(questions).find((s) => s.key === key)?.lines ?? [];

describe("minAttempts", () => {
  it("is at least 5, else a fifth of the class rounded up", () => {
    expect(minAttempts(17)).toBe(5);
    expect(minAttempts(48)).toBe(10);
  });
});

describe("revisionInsights", () => {
  it("lists the easy questions with the fewest right, ties to the most wrong", () => {
    const questions = [
      q(0, { difficulty: "easy", correct: 4, incorrect: 13, priority: "High" }),
      q(1, { difficulty: "easy", correct: 5, incorrect: 19 }),
      q(2, { difficulty: "easy", correct: 5, incorrect: 25, question_type: "numerical-integer" }),
      q(3, { difficulty: "easy", correct: 30, incorrect: 2 }),
      q(4, { difficulty: "hard", correct: 0, incorrect: 3 }),
    ];
    expect(lines(questions, "easy-lost")).toEqual([
      "Q1 (Chapter 1, High priority): only 4 of 48 got it right — 13 wrong, 31 skipped",
      "Q3 (Chapter 3, integer-type): only 5 of 48 got it right — 25 wrong, 18 skipped",
      "Q2 (Chapter 2): only 5 of 48 got it right — 19 wrong, 24 skipped",
    ]);
  });

  it("leaves out an easy question everyone got right", () => {
    const questions = [q(0, { difficulty: "easy", correct: N }), q(1, { difficulty: "easy", correct: 40, incorrect: 8 })];
    expect(lines(questions, "easy-lost")).toEqual(["Q2 (Chapter 2): only 40 of 48 got it right — 8 wrong, 0 skipped"]);
  });

  it("says when nobody got an easy question right, or nobody tried it", () => {
    const questions = [
      q(0, { difficulty: "easy", correct: 0, incorrect: 4 }),
      q(1, { difficulty: "easy", correct: 0, incorrect: 0 }),
    ];
    expect(lines(questions, "easy-lost")).toEqual([
      "Q1 (Chapter 1): nobody got it right — 4 wrong, 44 skipped",
      "Q2 (Chapter 2): skipped by all 48 students",
    ]);
  });

  it("ranks wrong answers by share of attempts, past the attempts floor, without the easy list's questions", () => {
    const questions = [
      q(0, { difficulty: "easy", correct: 1, incorrect: 20 }), // in the easy list
      q(1, { difficulty: "hard", correct: 1, incorrect: 19 }),
      q(2, { difficulty: "hard", correct: 0, incorrect: 9 }), // below 10 attempts
      q(3, { correct: 4, incorrect: 13, priority: "High" }),
      q(4, { correct: 20, incorrect: 10 }),
    ];
    expect(lines(questions, "most-wrong")).toEqual([
      "Q2 (Chapter 2, Hard): wrong in 19 of 20 attempts",
      "Q4 (Chapter 4, High priority, Medium): wrong in 13 of 17 attempts",
    ]);
  });

  it("names only the questions tied for the most skips, and the hard skip rate", () => {
    const questions = [
      q(0, { difficulty: "hard", correct: 1, incorrect: 1 }), // 46 skipped
      q(1, { difficulty: "hard", correct: 2, incorrect: 0 }), // 46 skipped
      q(2, { difficulty: "hard", correct: 3, incorrect: 0 }), // 45 skipped
      q(3, { correct: 40, incorrect: 8 }),
    ];
    expect(lines(questions, "most-skipped")).toEqual([
      "Q1 (Chapter 1) and Q2 (Chapter 2) were skipped by 46 of 48 each",
      "Hard questions were skipped 95% of the time on average",
    ]);
  });

  it("says nobody attempted the questions skipped by everyone", () => {
    const questions = [q(0, {}), q(1, { correct: 10 })];
    expect(lines(questions, "most-skipped")).toEqual(["Nobody attempted Q1 (Chapter 1)"]);
  });

  it("lists the three best answered, ties to test order", () => {
    const questions = [q(0, { correct: 22 }), q(1, { correct: 33 }), q(2, { correct: 22 }), q(3, { correct: 5 })];
    expect(lines(questions, "best-answered")).toEqual([
      "Q2 (Chapter 2): 33 of 48 right",
      "Q1 (Chapter 1): 22 of 48 right",
      "Q3 (Chapter 3): 22 of 48 right",
    ]);
  });

  it("leaves out a list with nothing in it", () => {
    expect(revisionInsights([]).length).toBe(0);
    const keys = revisionInsights([q(0, { correct: 48 })]).map((s) => s.key);
    expect(keys).toEqual(["best-answered"]);
  });
});
