import { describe, expect, it } from "vitest";
import { keptProgram, matchesProgram, programFilterSql } from "./program-filter";

describe("programFilterSql", () => {
  it("keeps one program as before", () => {
    expect(programFilterSql("JNV CoE")).toEqual({ sql: "AND student_program = @program", params: { program: "JNV CoE" } });
  });

  it("leaves out a program, keeping rows with no program", () => {
    expect(programFilterSql({ exclude: "JNV NVS" }, "f.student_program")).toEqual({
      sql: "AND (f.student_program IS NULL OR f.student_program != @excludeProgram)",
      params: { excludeProgram: "JNV NVS" },
    });
  });

  it("adds nothing for no program", () => {
    expect(programFilterSql(undefined)).toEqual({ sql: "", params: {} });
    expect(programFilterSql("")).toEqual({ sql: "", params: {} });
  });
});

describe("keptProgram and matchesProgram", () => {
  it("knows the one program kept", () => {
    expect(keptProgram("JNV NVS")).toBe("JNV NVS");
    expect(keptProgram({ exclude: "JNV NVS" })).toBeUndefined();
    expect(keptProgram(undefined)).toBeUndefined();
  });

  it("matches rows the way the SQL does", () => {
    expect(matchesProgram("JNV CoE", "JNV CoE")).toBe(true);
    expect(matchesProgram("JNV NVS", "JNV CoE")).toBe(false);
    expect(matchesProgram("JNV NVS", { exclude: "JNV NVS" })).toBe(false);
    expect(matchesProgram(null, { exclude: "JNV NVS" })).toBe(true);
    expect(matchesProgram("JNV NVS", undefined)).toBe(true);
    expect(matchesProgram("JNV NVS", "")).toBe(true);
  });
});
