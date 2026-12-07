/**
 * The session's meta_data.marking_scheme label ("4,-1", "1,-0.25") for a quiz built from a
 * CMS test. The CMS marks (pos_marks / neg_marks, which can be fractional) are cascaded into
 * the quiz by quiz-backend's /quiz/from-cms, so the label is read back from the quiz that was
 * actually built rather than assumed: it then matches what the scorer uses. A hardcoded
 * "4,-1" here once labelled CLAT's +1/-0.25 tests wrong.
 */

interface QuestionSetScheme {
  max_questions_allowed_to_attempt?: unknown;
  marking_scheme?: { correct?: unknown; wrong?: unknown } | null;
}

// Marks have at most 2 decimals; rounding drops float noise and keeps whole numbers as "4".
function formatMarks(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * "correct,wrong" for the quiz, from its question sets' marking schemes. When the sets
 * differ (e.g. JEE Advanced), the scheme covering the most attemptable questions wins, the
 * first one on a tie. Returns undefined when no set has a usable scheme.
 */
export function markingSchemeLabel(quiz: { question_sets?: unknown }): string | undefined {
  if (!Array.isArray(quiz.question_sets)) return undefined;

  const weights = new Map<string, number>();
  for (const set of quiz.question_sets as QuestionSetScheme[]) {
    const correct = Number(set?.marking_scheme?.correct);
    const wrong = Number(set?.marking_scheme?.wrong ?? 0);
    if (!Number.isFinite(correct) || !Number.isFinite(wrong)) continue;
    // quiz-backend stores the penalty as a negative number; normalise in case it is not.
    const label = `${formatMarks(correct)},${formatMarks(-Math.abs(wrong))}`;
    const attemptable = Number(set.max_questions_allowed_to_attempt);
    const weight = Number.isFinite(attemptable) && attemptable > 0 ? attemptable : 1;
    weights.set(label, (weights.get(label) ?? 0) + weight);
  }

  let best: string | undefined;
  let bestWeight = 0;
  for (const [label, weight] of weights) {
    if (weight > bestWeight) {
      best = label;
      bestWeight = weight;
    }
  }
  return best;
}

/**
 * Reads the built quiz back from quiz-backend and returns its marking scheme label, or
 * undefined if it cannot (the caller decides the fallback; a label must never fail a session).
 */
export async function fetchQuizMarkingSchemeLabel(
  quizBackendUrl: string,
  quizId: string
): Promise<string | undefined> {
  try {
    const res = await fetch(`${quizBackendUrl.replace(/\/$/, "")}/quiz/${encodeURIComponent(quizId)}`, {
      headers: { accept: "application/json" },
    });
    if (!res.ok) {
      console.warn(`Could not read quiz ${quizId} for its marking scheme: HTTP ${res.status}`);
      return undefined;
    }
    return markingSchemeLabel((await res.json()) as { question_sets?: unknown });
  } catch (err) {
    console.warn(`Could not read quiz ${quizId} for its marking scheme:`, err);
    return undefined;
  }
}
