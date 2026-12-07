import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchQuizMarkingSchemeLabel, markingSchemeLabel } from "./quiz-marking-scheme";

function set(correct: number, wrong: number, attemptable = 10) {
  return { max_questions_allowed_to_attempt: attemptable, marking_scheme: { correct, wrong, skipped: 0 } };
}

describe("markingSchemeLabel", () => {
  it("labels whole-number schemes without decimals", () => {
    expect(markingSchemeLabel({ question_sets: [set(4, -1), set(4, -1)] })).toBe("4,-1");
  });

  it("keeps fractional marks as built (CLAT +1/-0.25)", () => {
    expect(markingSchemeLabel({ question_sets: [set(1, -0.25, 120)] })).toBe("1,-0.25");
  });

  it("drops float noise and normalises the penalty sign", () => {
    expect(markingSchemeLabel({ question_sets: [set(2.5, 0.83 * 1.0000000001)] })).toBe("2.5,-0.83");
    expect(markingSchemeLabel({ question_sets: [set(1, 0)] })).toBe("1,0");
  });

  it("picks the scheme covering the most attemptable questions when sets differ", () => {
    const quiz = { question_sets: [set(3, -1, 4), set(4, -1, 6), set(4, -2, 8), set(4, -1, 6)] };
    expect(markingSchemeLabel(quiz)).toBe("4,-1");
  });

  it("returns undefined when no set carries a scheme", () => {
    expect(markingSchemeLabel({})).toBeUndefined();
    expect(markingSchemeLabel({ question_sets: [{ max_questions_allowed_to_attempt: 5 }] })).toBeUndefined();
  });
});

describe("fetchQuizMarkingSchemeLabel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the built quiz back from quiz-backend", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(() =>
      Promise.resolve(new Response(JSON.stringify({ question_sets: [set(1, -0.25)] }), { status: 200 }))
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchQuizMarkingSchemeLabel("http://quiz-backend.local/", "abc")).toBe("1,-0.25");
    expect(String(fetchMock.mock.calls[0][0])).toBe("http://quiz-backend.local/quiz/abc");
  });

  it("returns undefined instead of throwing when quiz-backend fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response("nope", { status: 500 }))));
    expect(await fetchQuizMarkingSchemeLabel("http://quiz-backend.local", "abc")).toBeUndefined();
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("down"))));
    expect(await fetchQuizMarkingSchemeLabel("http://quiz-backend.local", "abc")).toBeUndefined();
  });
});
