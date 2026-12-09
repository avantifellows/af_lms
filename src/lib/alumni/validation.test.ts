import { describe, expect, it } from "vitest";
import { afterSave, answerLabel, reviewSave, staysAfterClear, validateValues, visibleValues } from "./validation";

// The review runs on the record as it will be after the save: a blank is
// never sent, so the saved value stays and the checks must still see it.

const CTX = { currentYear: 2026, g12Year: 2020 };
type V = Record<string, string>;
const errorsOf = (submitted: V, previous: V) => reviewSave(submitted, previous, CTX).errors;

describe("afterSave", () => {
  it("keeps saved values where the form is blank and takes every filled one", () => {
    expect(afterSave({ degree_ug: "MBBS", branch_id_ug: "" }, { degree_ug: "BTech/BE", branch_id_ug: "CSIT013" }))
      .toEqual({ degree_ug: "MBBS", branch_id_ug: "CSIT013" });
  });
});

describe("clearing one field of a blocked pair", () => {
  const studying = { ug_status: "Studying", current_status: "Studying" };

  it("still blocks MBBS on the saved CS branch", () => {
    const previous = { ...studying, degree_ug: "BTech/BE", branch_id_ug: "CSIT013" };
    expect(errorsOf({ ...studying, degree_ug: "MBBS", branch_id_ug: "" }, previous)).toHaveProperty("degree_ug");
  });

  it("still blocks a 1-year BTech against the saved start year", () => {
    const previous = { ...studying, degree_ug: "BTech/BE", start_year_ug: "2025" };
    const submitted = { ug_status: "Graduated", current_status: "Studying", degree_ug: "BTech/BE", start_year_ug: "", year_of_graduation_ug: "2026" };
    expect(errorsOf(submitted, previous)).toHaveProperty("year_of_graduation_ug");
  });

  it("still blocks PG starting before the saved UG graduation", () => {
    const base = { ug_status: "Graduated", degree_ug: "BTech/BE", start_year_ug: "2020", pg_status: "Studying", degree_pg: "MTech" };
    const previous = { ...base, year_of_graduation_ug: "2024" };
    expect(errorsOf({ ...base, year_of_graduation_ug: "", start_year_pg: "2022" }, previous)).toHaveProperty("start_year_pg");
  });

  it("still blocks Employed against the saved Not Employed", () => {
    const previous = { current_status: "Studying", employment_status: "Not Employed - Seeking Work" };
    expect(errorsOf({ current_status: "Employed", employment_status: "" }, previous)).toHaveProperty("employment_status");
  });

  it("leaves an old record's pair alone when neither field changes", () => {
    const previous = { ...studying, degree_ug: "MBBS", branch_id_ug: "CSIT013" };
    expect(errorsOf({ ...previous, current_status: "Studying" }, previous)).toEqual({});
  });
});

describe("visibleValues", () => {
  it("leaves out values that no longer apply (work after switching to Not Employed)", () => {
    const saved = visibleValues({ employment_status: "Not Employed - Seeking Work", current_org_name: "Infosys", current_ctc: "500" });
    expect(saved).toHaveProperty("employment_status");
    expect(saved).not.toHaveProperty("current_org_name");
    expect(saved).not.toHaveProperty("current_ctc");
  });

  it("keeps an old value whose controlling answer was never filled in", () => {
    expect(visibleValues({ current_org_name: "Infosys" })).toHaveProperty("current_org_name", "Infosys");
  });
});

describe("medical course length", () => {
  it.each(["MBBS", "BAMS", "BHMS", "BNYS", "BVSc"])("asks to confirm a 4-year %s instead of blocking it", (degree) => {
    const v = { ug_status: "Graduated", degree_ug: degree, start_year_ug: "2020", year_of_graduation_ug: "2024" };
    const review = reviewSave(v, {}, CTX);
    expect(review.errors).not.toHaveProperty("year_of_graduation_ug");
    expect(review.warnings.map((w) => w.id)).toContain("ug-duration");
  });
});

describe("old records' spellings", () => {
  it("checks a legacy NO against a Gap year status", () => {
    expect(errorsOf({ did_you_take_a_gap_year: "NO", current_status: "Gap Year" }, {})).toHaveProperty("did_you_take_a_gap_year");
    expect(errorsOf({ did_you_take_a_gap_year: "No", ug_status: "Gap year" }, {})).toHaveProperty("did_you_take_a_gap_year");
  });
});

describe("graduation year for every status", () => {
  it("while studying it's the expected year: future is fine, the course length is still checked, a passed year is asked about", () => {
    const studying = { ug_status: "Studying", current_status: "Studying", degree_ug: "BTech/BE", start_year_ug: "2024" };
    expect(errorsOf({ ...studying, year_of_graduation_ug: "2028" }, {})).toEqual({});
    expect(reviewSave({ ...studying, year_of_graduation_ug: "2028" }, {}, CTX).warnings).toEqual([]);
    expect(errorsOf({ ...studying, year_of_graduation_ug: "2034" }, {})).toHaveProperty("year_of_graduation_ug"); // 10 years: impossible
    expect(reviewSave({ ...studying, year_of_graduation_ug: "2029" }, {}, CTX).warnings.map((w) => w.id)).toContain("ug-duration"); // 5: confirm
    expect(errorsOf({ ...studying, year_of_graduation_ug: "2023" }, {})).toHaveProperty("year_of_graduation_ug"); // before start

    const late = { ...studying, start_year_ug: "2021", year_of_graduation_ug: "2025" };
    expect(reviewSave(late, {}, CTX).warnings.map((w) => w.id)).toContain("ug-expected-passed");
  });

  it("once graduated it can't be in the future; after discontinuing only the order is checked", () => {
    const graduated = { ug_status: "Graduated", current_status: "Seeking Work", degree_ug: "BTech/BE", start_year_ug: "2024", year_of_graduation_ug: "2028" };
    expect(errorsOf(graduated, {})).toHaveProperty("year_of_graduation_ug");
    const left = { ...graduated, ug_status: "Discontinued Studies", current_status: "Discontinued Studies", year_of_graduation_ug: "2025" };
    expect(errorsOf(left, {})).toEqual({});
    expect(reviewSave(left, {}, CTX).warnings.map((w) => w.id)).not.toContain("ug-duration");
  });
});

describe("checks run on what applies after the merge (second review)", () => {
  it("doesn't block a valid edit on a saved value that no longer applies", () => {
    // PG applies only after UG = Graduated: back to Studying, the saved PG answers no longer apply.
    const previous = {
      ug_status: "Graduated", degree_ug: "BTech/BE", start_year_ug: "2019", year_of_graduation_ug: "2023",
      pg_status: "Studying", degree_pg: "MTech", start_year_pg: "2023",
    };
    for (const pgStart of ["2020", "2099", ""]) {
      const review = reviewSave({ ...previous, ug_status: "Studying", start_year_pg: pgStart }, previous, CTX);
      expect(review.errors).toEqual({});
      expect(review.values).not.toHaveProperty("start_year_pg");
    }
  });

  it("doesn't send a typed value that doesn't apply to the saved answers", () => {
    const previous = { current_status: "Seeking Work", employment_status: "Not Employed - Seeking Work" };
    const review = reviewSave({ ...previous, employment_status: "", current_org_name: "Infosys" }, previous, CTX);
    expect(review.errors).toEqual({});
    expect(review.values).not.toHaveProperty("current_org_name");
  });

  it("still blocks MBBS on a saved CS branch that was cleared in the form", () => {
    const previous = { ug_status: "Studying", current_status: "Studying", degree_ug: "BTech/BE", branch_id_ug: "CSIT013" };
    expect(errorsOf({ ...previous, degree_ug: "MBBS", branch_id_ug: "" }, previous)).toHaveProperty("degree_ug");
  });
});

describe("reviewSave with clear (one alumnus's form)", () => {
  const previous = { ug_status: "Studying", college_id_ug: "C-1269", branch_id_ug: "AIML024", degree_ug: "BTech/BE" };

  it("keeps a blanked saved answer without clear (bulk edit)", () => {
    const review = reviewSave({ ...previous, college_id_ug: "" }, previous, CTX);
    expect(review.cleared).toEqual([]);
    expect(review.warnings).toEqual([]);
  });

  it("clears a blanked saved answer, asking to confirm, and checks the record as it will be", () => {
    const review = reviewSave({ ...previous, college_id_ug: "" }, previous, CTX, true);
    expect(review.cleared).toEqual(["college_id_ug"]);
    expect(review.values.college_id_ug).toBe("");
    expect(review.warnings).toEqual([
      expect.objectContaining({ id: "clear:college_id_ug", level: "warning", field: "college_id_ug", message: expect.stringMatching(/clears the saved College/) }),
    ]);
  });

  it("clears every blanked saved answer, shown or not, but never one that was blank already", () => {
    const review = reviewSave({ ug_status: "", college_id_ug: "", branch_id_ug: "", degree_ug: "" }, previous, CTX, true);
    expect(review.cleared).toEqual(["ug_status", "college_id_ug", "branch_id_ug", "degree_ug"]);
    expect(reviewSave({ ...previous, pg_status: "" }, previous, CTX, true).cleared).toEqual([]);
    // An old UG college the form shows only because it holds a value (no UG status).
    expect(reviewSave({ college_id_ug: "" }, { college_id_ug: "C-1269" }, CTX, true).cleared).toEqual(["college_id_ug"]);
  });

  it("never clears a saved answer the person didn't blank, even when new answers hide it", () => {
    const review = reviewSave({ ...previous, ug_status: "Gap Year" }, previous, CTX, true);
    expect(review.cleared).toEqual([]);
  });

  it("never clears the contact status", () => {
    const withStatus = { ...previous, contact_status: "Contacted - Positive Response" };
    expect(reviewSave({ ...withStatus, contact_status: "" }, withStatus, CTX, true).cleared).toEqual([]);
  });

  it("names saved answers that go with a cleared one but stay: a college's branch, the answers under a status", () => {
    const saved = { ug_status: "Studying", college_id_ug: "C-1", branch_id_ug: "B-1", degree_ug: "BTech/BE" };
    expect(staysAfterClear(["college_id_ug"], saved)).toEqual(["branch_id_ug"]);
    expect(staysAfterClear(["college_id_ug", "branch_id_ug"], saved)).toEqual([]);
    expect(staysAfterClear(["ug_status"], saved)).toEqual(["college_id_ug", "branch_id_ug", "degree_ug"]);
  });

  it("labels UG and PG answers apart", () => {
    expect(answerLabel("college_id_ug")).toBe("College (UG)");
    expect(answerLabel("college_id_pg")).toBe("College (PG)");
  });
});

describe("number limits", () => {
  it("caps years of experience", () => {
    expect(validateValues({ years_of_experience: "60" })).toEqual({});
    expect(validateValues({ years_of_experience: "99999999999" })).toEqual({ years_of_experience: "Enter a number up to 60." });
  });
});
