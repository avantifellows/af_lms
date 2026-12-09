import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetServerSession } = vi.hoisted(() => ({ mockGetServerSession: vi.fn() }));

vi.mock("next-auth", () => ({ getServerSession: mockGetServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), withTransaction: vi.fn() }));

import { query, withTransaction } from "@/lib/db";
import { HOLISTIC_CLOSING_PHASE_CHANGED_ERROR } from "@/lib/holistic-phase-messages";
import { DELETE, GET, PATCH, POST } from "./route";

const mockQuery = vi.mocked(query);
const mockWithTransaction = vi.mocked(withTransaction);

describe("/api/holistic-mentorship/phase-plans", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each(["", "null", undefined])("rejects missing Phase Plan Program context (%s)", async (programId) => {
    const query = programId === undefined ? "" : `&program_id=${programId}`;
    const response = await GET(new NextRequest(
      `http://localhost/api/holistic-mentorship/phase-plans?academic_year=2026-2027${query}`,
    ));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid Program" });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it.each([{}, { program_id: null }, { program_id: "" }, { program_id: "1" }])(
    "rejects missing or non-numeric mutation Program context",
    async (program) => {
      const response = await POST(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
        method: "POST",
        body: JSON.stringify({ action: "create", academic_year: "2026-2027", ...program }),
      }));

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid request body" });
      expect(mockGetServerSession).not.toHaveBeenCalled();
    },
  );

  it("rejects unauthenticated reads before database access", async () => {
    mockGetServerSession.mockResolvedValue(null);

    const response = await GET(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans?academic_year=2026-2027&program_id=1"));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects a malformed Academic Year before Plan data access", async () => {
    mockGetServerSession.mockResolvedValue({ user: { email: "hm-admin@example.com" } });
    mockQuery.mockResolvedValueOnce([{
      email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
      school_codes: null, regions: null, program_ids: [1], read_only: false, user_id: 9,
    }]);

    const response = await GET(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans?academic_year=2026-2028&program_id=1"));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid Academic Year" });
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it.each(["program_manager", "program_admin"] as const)(
    "denies an in-scope %s access to Phase Setup",
    async (role) => {
    mockGetServerSession.mockResolvedValue({ user: { email: `${role}@example.com` } });
    mockQuery
      .mockResolvedValueOnce([{
        email: `${role}@example.com`, level: 3, role,
        school_codes: null, regions: null, program_ids: [1],
        read_only: false, user_id: 9,
      }])
      .mockResolvedValueOnce([{ program_id: 1 }])
      .mockResolvedValue([]);

    const response = await GET(new NextRequest(
      "http://localhost/api/holistic-mentorship/phase-plans?academic_year=2026-2027&program_id=1",
    ));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Forbidden" });
    expect(mockQuery).toHaveBeenCalledTimes(1);
    },
  );

  it("preserves Phase Plan reads for a read-only Holistic Mentorship Admin", async () => {
    mockGetServerSession.mockResolvedValue({ user: { email: "hm-admin@example.com" } });
    mockQuery
      .mockResolvedValueOnce([{
        email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
        school_codes: null, regions: null, program_ids: [1], read_only: true, user_id: 9,
      }])
      .mockResolvedValueOnce([]);

    const response = await GET(new NextRequest(
      "http://localhost/api/holistic-mentorship/phase-plans?academic_year=2026-2027&program_id=1",
    ));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ plan: null });
  });

  describe("what opening a Locked Phase would close", () => {
    const impactUrl = (phaseId: string) =>
      `http://localhost/api/holistic-mentorship/phase-plans?program_id=1&open_impact_phase_id=${phaseId}`;
    const admin = {
      email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
      school_codes: null, regions: null, program_ids: [1], read_only: false, user_id: 9,
    };

    it("is denied to a Program Manager before any count is read", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: "pm@example.com" } });
      mockQuery
        .mockResolvedValueOnce([{ ...admin, email: "pm@example.com", role: "program_manager" }])
        .mockResolvedValue([]);

      const response = await GET(new NextRequest(impactUrl("16")));

      expect(response.status).toBe(403);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it.each(["abc", "0", "-3", "1.5", ""])("rejects the Phase id %j", async (phaseId) => {
      mockGetServerSession.mockResolvedValue({ user: { email: admin.email } });
      mockQuery.mockResolvedValueOnce([admin]);

      const response = await GET(new NextRequest(impactUrl(phaseId)));

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid Phase" });
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("is not found for a Phase outside the Program or not Locked", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: admin.email } });
      mockQuery.mockResolvedValueOnce([admin]).mockResolvedValueOnce([]);

      const response = await GET(new NextRequest(impactUrl("16")));

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Phase not found" });
    });

    it("returns counts only for the Phase that will close", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: admin.email } });
      mockQuery
        .mockResolvedValueOnce([admin])
        .mockResolvedValueOnce([{ phase_plan_id: "7", grade_id: "3", grade: "12", position: 4, academic_year: "2026-2027" }])
        .mockResolvedValueOnce([{ id: "15", number: "2" }])
        .mockResolvedValueOnce([{ without_notes: "45", drafts: "1" }]);

      const response = await GET(new NextRequest(impactUrl("16")));

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        impact: { closing: { id: 15, number: 2, menteesWithoutNotes: 45, unsubmittedDrafts: 1 } },
      });
      expect(mockQuery.mock.calls[1][1]).toEqual([16, 1, "2026-2027"]);
    });
  });

  describe("opening a Phase with the Phase the Admin was told would close", () => {
    const hmAdmin = {
      email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
      school_codes: null, regions: null, program_ids: [1], read_only: false, user_id: 9,
    };
    const open = (extra: Record<string, unknown>) => PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
      method: "PATCH",
      body: JSON.stringify({ action: "state", program_id: 1, phase_id: 21, expected_revision: 2, state: "open", confirmed: true, ...extra }),
    }));

    it.each(["15", 0, -3, 1.5, true, {}])("rejects a malformed expected_closing_phase_id (%j) before any write", async (value) => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([hmAdmin]);

      const response = await open({ expected_closing_phase_id: value });

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid state change" });
      expect(mockWithTransaction).not.toHaveBeenCalled();
    });

    it.each([
      ["a Phase id", 15, [{ id: "18" }]],
      ["null, meaning no Phase closes", null, [{ id: "15" }]],
    ] as const)("answers 409 when it was %s and a different Phase would close now", async (_name, expected, closingNow) => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([hmAdmin]);
      const client = {
        query: vi.fn()
          .mockResolvedValueOnce({ rows: [{ id: "7" }] })
          .mockResolvedValueOnce({ rows: [{ id: "21", revision: 2, state: "locked", academic_year: "2026-2027", frozen_at: null, ever_opened: false, used: false }] })
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ rows: [...closingNow] }),
      };
      mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

      const response = await open({ expected_closing_phase_id: expected });

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: HOLISTIC_CLOSING_PHASE_CHANGED_ERROR });
      expect(client.query).toHaveBeenCalledTimes(4);
    });

    it("does not run the check when the screen sent no expected_closing_phase_id", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([hmAdmin]);
      const client = {
        query: vi.fn()
          .mockResolvedValueOnce({ rows: [{ id: "7" }] })
          .mockResolvedValueOnce({ rows: [{ id: "21", revision: 2, state: "locked", academic_year: "2026-2027", frozen_at: null, ever_opened: false, used: false }] })
          .mockResolvedValueOnce({ rows: [] })
          .mockResolvedValueOnce({ rows: [{ grade: "11", title: "Belonging", guidance_markdown: "Discuss goals", question_count: "1", valid_question_count: "1" }] })
          .mockResolvedValueOnce({ rows: [{ revision: 3 }] })
          .mockResolvedValueOnce({ rows: [] }),
      };
      mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

      const response = await open({});

      expect(response.status).toBe(200);
      expect(client.query).toHaveBeenCalledTimes(6);
    });
  });

  describe("reordering Phases", () => {
    const hmAdmin = {
      email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
      school_codes: null, regions: null, program_ids: [1], read_only: false, user_id: 9,
    };
    const reorder = (phases: unknown) => PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
      method: "PATCH",
      body: JSON.stringify({ action: "reorder", program_id: 1, academic_year: "2026-2027", phases }),
    }));

    it.each([
      ["not a list", "21,22"],
      ["an entry that is not an object", [null]],
      ["an entry without a revision", [{ id: 21 }]],
      ["an id sent as text", [{ id: "21", expected_revision: 1 }]],
    ])("rejects a Phase order with %s before any write", async (_name, phases) => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([hmAdmin]);

      const response = await reorder(phases);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid Phase order" });
      expect(mockWithTransaction).not.toHaveBeenCalled();
    });

    it("passes a well-formed order to the Plan, which locks the Plan row first", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([hmAdmin]);
      const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
      mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

      const response = await reorder([{ id: 22, expected_revision: 1 }, { id: 21, expected_revision: 2 }]);

      // The Plan lock found no Plan for the year, so nothing is read or moved.
      expect(response.status).toBe(409);
      expect((await response.json()).error).toBe("Phase order changed");
      expect(client.query).toHaveBeenCalledOnce();
      expect(client.query.mock.calls[0][1]).toEqual([1, "2026-2027"]);
      expect(String(client.query.mock.calls[0][0])).toContain("FOR UPDATE");
    });
  });

  describe("deleting a Phase", () => {
    const hmAdmin = {
      email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
      school_codes: null, regions: null, program_ids: [1], read_only: false, user_id: 9,
    };
    const remove = (body: Record<string, unknown>) => DELETE(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
      method: "DELETE",
      body: JSON.stringify(body),
    }));

    it.each([{}, { program_id: "1", phase_id: 21, expected_revision: 1 }])(
      "rejects a request without a numeric Program (%j) before the session is read", async (body) => {
      const response = await remove(body);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid Program" });
      expect(mockGetServerSession).not.toHaveBeenCalled();
    });

    it("denies a read-only Holistic Mentorship Admin before any write", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([{ ...hmAdmin, read_only: true }]).mockResolvedValue([]);

      const response = await remove({ program_id: 1, phase_id: 21, expected_revision: 1 });

      expect(response.status).toBe(403);
      expect(mockWithTransaction).not.toHaveBeenCalled();
    });

    it.each([
      ["no Phase id", { expected_revision: 1 }],
      ["a Phase id sent as text", { phase_id: "21", expected_revision: 1 }],
      ["no revision", { phase_id: 21 }],
    ])("rejects %s before any write", async (_name, body) => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([hmAdmin]);

      const response = await remove({ program_id: 1, ...body });

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid Phase" });
      expect(mockWithTransaction).not.toHaveBeenCalled();
    });

    it("answers 404 when the Plan lock finds no such Phase in the Program, and reads nothing else", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([hmAdmin]);
      const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };
      mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

      const response = await remove({ program_id: 1, phase_id: 21, expected_revision: 1 });

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Phase not found" });
      expect(client.query).toHaveBeenCalledOnce();
      expect(client.query.mock.calls[0][1]).toEqual([21, 1]);
    });

    it("deletes a never-opened Locked Phase, locking the Plan row before the Phase row", async () => {
      mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
      mockQuery.mockResolvedValueOnce([hmAdmin]);
      const client = {
        query: vi.fn()
          .mockResolvedValueOnce({ rows: [{ id: "7" }] })
          .mockResolvedValueOnce({ rows: [{
            id: "21", phase_plan_id: "7", position: 3, revision: 1, state: "locked",
            guidance_markdown: "", academic_year: "2026-2027", frozen_at: null,
            grade: "11", ever_opened: false, used: false,
          }] })
          .mockResolvedValue({ rows: [] }),
      };
      mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

      const response = await remove({ program_id: 1, phase_id: 21, expected_revision: 1 });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, id: 21 });
      expect(String(client.query.mock.calls[0][0])).toContain("FOR UPDATE OF plan");
      expect(String(client.query.mock.calls[1][0])).toContain("FOR UPDATE OF p");
      const audits = client.query.mock.calls
        .filter(([sql]) => String(sql).includes("phase_mutation_audits"))
        .map(([, params]) => params);
      expect(audits).toEqual([[7, 21, "deleted", 9, hmAdmin.email]]);
      // The Phase row itself is deleted, by id and the revision the Admin saw.
      const deletes = client.query.mock.calls
        .filter(([sql]) => /DELETE FROM holistic_mentorship_phases\s+WHERE id = \$1 AND revision = \$2/.test(String(sql)));
      expect(deletes.map(([, params]) => params)).toEqual([[21, 1]]);
    });
  });

  it("lets a Holistic Mentorship Admin create the blank current-year Plan", async () => {
    mockGetServerSession.mockResolvedValue({ user: { email: "hm-admin@example.com" } });
    mockQuery.mockResolvedValueOnce([{
      email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
      school_codes: null, regions: null, program_ids: [1], read_only: false, user_id: 9,
    }]);
    const client = { query: vi.fn().mockResolvedValueOnce({ rows: [{ id: "7" }] }) };
    mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

    const response = await POST(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
      method: "POST",
      body: JSON.stringify({ action: "create", academic_year: "2026-2027", program_id: 1 }),
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, id: 7 });
    expect(client.query.mock.calls[0][1]).toEqual([1, "2026-2027"]);
  });

  it("attributes a Phase update by email when the actor has no User row", async () => {
    mockGetServerSession.mockResolvedValue({ user: { email: "hm-admin@example.com" } });
    mockQuery.mockResolvedValueOnce([{
      email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
      school_codes: null, regions: null, program_ids: [1], read_only: false, user_id: null,
    }]);
    const client = {
      query: vi.fn()
        .mockResolvedValueOnce({ rows: [{ id: "7" }] }) // Plan lock, taken before the Phase row
        .mockResolvedValueOnce({ rows: [{
          id: "21", phase_plan_id: "7", position: 1, revision: 2, state: "open",
          guidance_markdown: "Old Guidance", academic_year: "2026-2027", frozen_at: null,
          grade: "12", ever_opened: true, used: false,
        }] })
        .mockResolvedValueOnce({ rows: [{ id: "41" }] })
        .mockResolvedValueOnce({ rows: [{ revision: 3 }] })
        .mockResolvedValue({ rows: [] }),
    };
    mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

    const response = await PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
      method: "PATCH",
      body: JSON.stringify({
        action: "update",
        program_id: 1,
        phase_id: 21,
        expected_revision: 2,
        confirmed: true,
        grade: 12,
        title: "New title",
        guidance_markdown: "New Guidance",
        questions: [{ id: 41, text: "New Question" }],
      }),
    }));

    expect(response.status).toBe(200);
    expect(client.query.mock.calls.at(-1)?.[1]).toEqual([
      7, 21, "definition_updated", null, "hm-admin@example.com",
    ]);
  });

  describe("replacing an Active Phase (#614)", () => {
    const hmAdmin = {
      email: "hm-admin@example.com", level: 3, role: "holistic_mentorship_admin",
      school_codes: null, regions: null, program_ids: [1], read_only: false, user_id: 9,
    };

    describe("GET replace_impact_phase_id", () => {
      const url = (phaseId: string) =>
        `http://localhost/api/holistic-mentorship/phase-plans?program_id=1&replace_impact_phase_id=${phaseId}`;

      it("denies a Program Manager before any count is read", async () => {
        mockGetServerSession.mockResolvedValue({ user: { email: "pm@example.com" } });
        mockQuery.mockResolvedValueOnce([{ ...hmAdmin, email: "pm@example.com", role: "program_manager" }]);

        const response = await GET(new NextRequest(url("30")));

        expect(response.status).toBe(403);
        expect(mockQuery).toHaveBeenCalledTimes(1);
      });

      it.each(["abc", "0", "-1", ""])("rejects malformed draft id %j", async (phaseId) => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([hmAdmin]);

        const response = await GET(new NextRequest(url(phaseId)));

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: "Invalid Phase" });
      });

      it("returns 404 when not a current-year Replacement Draft of the Program", async () => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([hmAdmin]).mockResolvedValueOnce([]);

        const response = await GET(new NextRequest(url("30")));

        expect(response.status).toBe(404);
        expect(await response.json()).toEqual({ error: "Phase not found" });
      });

      it("returns the replace impact for a valid Replacement Draft", async () => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery
          .mockResolvedValueOnce([hmAdmin])
          .mockResolvedValueOnce([{ id: "21", number: "5", title: "Career Clarity", program_name: "JNV CoE" }])
          .mockResolvedValueOnce([{ submitted_notes: "11", unsubmitted_drafts: "1", follow_up_notes: "8" }]);

        const response = await GET(new NextRequest(url("30")));

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
          impact: {
            programName: "JNV CoE",
            archiving: {
              id: 21, number: 5, title: "Career Clarity",
              submittedNotes: 11, unsubmittedDrafts: 1, followUpNotes: 8,
            },
          },
        });
      });
    });

    describe("POST action: prepare_replacement", () => {
      const post = (body: Record<string, unknown>) =>
        POST(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "POST",
          body: JSON.stringify({ action: "prepare_replacement", program_id: 1, ...body }),
        }));

      it("denies a read-only Holistic Mentorship Admin before any write", async () => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([{ ...hmAdmin, read_only: true }]);

        const response = await post({
          phase_id: 21, expected_revision: 1, title: "Wellbeing",
          guidance_markdown: "", questions: [{ text: "Q1" }],
        });

        expect(response.status).toBe(403);
        expect(mockWithTransaction).not.toHaveBeenCalled();
      });

      it.each([
        ["missing phase_id", { expected_revision: 1, title: "W", guidance_markdown: "", questions: [{ text: "Q" }] }],
        ["missing expected_revision", { phase_id: 21, title: "W", guidance_markdown: "", questions: [{ text: "Q" }] }],
        ["non-array questions", { phase_id: 21, expected_revision: 1, title: "W", guidance_markdown: "", questions: "Q" }],
        ["missing guidance_markdown", { phase_id: 21, expected_revision: 1, title: "W", questions: [{ text: "Q" }] }],
      ])("rejects %s before any write", async (_name, body) => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([hmAdmin]);

        const response = await post(body);

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: "Invalid Replacement Draft" });
        expect(mockWithTransaction).not.toHaveBeenCalled();
      });

      it("prepares a Replacement Draft for an Active Phase", async () => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([hmAdmin]);
        const client = {
          query: vi.fn()
            .mockResolvedValueOnce({ rows: [{ id: "7" }] })
            .mockResolvedValueOnce({ rows: [{
              id: "21", phase_plan_id: "7", grade_id: "12", position: 2, revision: 3, state: "open",
              replaces_phase_id: null, guidance_markdown: "G", academic_year: "2026-2027",
              frozen_at: null, grade: "12", ever_opened: true, used: false, has_waiting_draft: false,
            }] })
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [{ id: "30" }] })
            .mockResolvedValue({ rows: [] }),
        };
        mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

        const response = await post({
          phase_id: 21, expected_revision: 3, title: "Wellbeing",
          guidance_markdown: "", questions: [{ text: "How are you?" }],
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, id: 30, revision: 1 });
      });
    });

    describe("PATCH action: replace", () => {
      const patch = (body: Record<string, unknown>) =>
        PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "PATCH",
          body: JSON.stringify({ action: "replace", program_id: 1, ...body }),
        }));

      it.each([
        ["missing confirmed", { phase_id: 30, expected_revision: 1, expected_archiving_phase_id: 21 }],
        ["confirmed false", { phase_id: 30, expected_revision: 1, expected_archiving_phase_id: 21, confirmed: false }],
        ["missing expected_archiving_phase_id", { phase_id: 30, expected_revision: 1, confirmed: true }],
        ["non-numeric phase_id", { phase_id: "30", expected_revision: 1, expected_archiving_phase_id: 21, confirmed: true }],
      ])("rejects %s before any write", async (_name, body) => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([hmAdmin]);

        const response = await patch(body);

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: "Invalid Phase replacement" });
        expect(mockWithTransaction).not.toHaveBeenCalled();
      });

      it("runs replaceHolisticPhase when valid", async () => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([hmAdmin]);
        const client = {
          query: vi.fn()
            .mockResolvedValueOnce({ rows: [{ id: "7" }] })
            .mockResolvedValueOnce({ rows: [{
              id: "30", phase_plan_id: "7", grade_id: "12", position: 3, revision: 1, state: "replacement_draft",
              replaces_phase_id: "21", guidance_markdown: "G", academic_year: "2026-2027",
              frozen_at: null, grade: "12", ever_opened: false, used: false, has_waiting_draft: false,
            }] })
            .mockResolvedValueOnce({ rows: [{ id: "21", phase_plan_id: "7", grade_id: "12", position: 2, state: "open", number: "5" }] })
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [{ grade: "12", title: "Wellbeing", guidance_markdown: "G", question_count: "1", valid_question_count: "1" }] })
            .mockResolvedValueOnce({ rows: [{ revision: 4 }] })
            .mockResolvedValueOnce({ rows: [{ revision: 2 }] })
            .mockResolvedValue({ rows: [] }),
        };
        mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

        const response = await patch({
          phase_id: 30, expected_revision: 1, expected_archiving_phase_id: 21, confirmed: true,
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, id: 30, revision: 2 });
      });
    });

    describe("PATCH action: undo_replacement", () => {
      const patch = (body: Record<string, unknown>) =>
        PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "PATCH",
          body: JSON.stringify({ action: "undo_replacement", program_id: 1, ...body }),
        }));

      it.each([
        ["missing confirmed", { phase_id: 30, expected_revision: 2 }],
        ["confirmed false", { phase_id: 30, expected_revision: 2, confirmed: false }],
        ["missing phase_id", { expected_revision: 2, confirmed: true }],
      ])("rejects %s before any write", async (_name, body) => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([hmAdmin]);

        const response = await patch(body);

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: "Invalid replacement undo" });
        expect(mockWithTransaction).not.toHaveBeenCalled();
      });

      it("runs undoHolisticPhaseReplacement when valid", async () => {
        mockGetServerSession.mockResolvedValue({ user: { email: hmAdmin.email } });
        mockQuery.mockResolvedValueOnce([hmAdmin]);
        const client = {
          query: vi.fn()
            .mockResolvedValueOnce({ rows: [{ id: "7" }] })
            .mockResolvedValueOnce({ rows: [{
              id: "30", phase_plan_id: "7", grade_id: "12", position: 3, revision: 2, state: "open",
              replaces_phase_id: "21", guidance_markdown: "G", academic_year: "2026-2027",
              frozen_at: null, grade: "12", ever_opened: true, used: false, has_waiting_draft: false,
            }] })
            .mockResolvedValueOnce({ rows: [] })
            .mockResolvedValueOnce({ rows: [{ id: "21", state: "archived" }] })
            .mockResolvedValueOnce({ rows: [{ revision: 3 }] })
            .mockResolvedValueOnce({ rows: [{ revision: 5 }] })
            .mockResolvedValue({ rows: [] }),
        };
        mockWithTransaction.mockImplementation(async (fn) => fn(client as never));

        const response = await patch({ phase_id: 30, expected_revision: 2, confirmed: true });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, id: 30, revision: 3 });
      });
    });

    describe("role access matrix across phase-plans reads and actions", () => {
      const permissionFor = (role: string, level: number, readOnly: boolean) => ({
        email: `${role}${readOnly ? "-ro" : ""}@example.com`,
        level,
        role,
        school_codes: null,
        regions: null,
        program_ids: [1],
        read_only: readOnly,
        user_id: 9,
      });

      const writeRequests: Array<[string, () => Promise<Response>]> = [
        ["POST create", () => POST(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "POST",
          body: JSON.stringify({ action: "create", program_id: 1, academic_year: "2026-2027" }),
        }))],
        ["POST add", () => POST(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "POST",
          body: JSON.stringify({
            action: "add", program_id: 1, academic_year: "2026-2027",
            grade: 11, title: "P", guidance_markdown: "", questions: [{ text: "Q" }],
          }),
        }))],
        ["POST prepare_replacement", () => POST(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "POST",
          body: JSON.stringify({
            action: "prepare_replacement", program_id: 1, phase_id: 21, expected_revision: 1,
            title: "Draft", guidance_markdown: "", questions: [{ text: "Q" }],
          }),
        }))],
        ["PATCH update", () => PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "PATCH",
          body: JSON.stringify({
            action: "update", program_id: 1, phase_id: 21, expected_revision: 1, confirmed: false,
            grade: 11, title: "P", guidance_markdown: "", questions: [{ text: "Q" }],
          }),
        }))],
        ["PATCH state", () => PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "PATCH",
          body: JSON.stringify({
            action: "state", program_id: 1, phase_id: 21, expected_revision: 1, state: "open", confirmed: true,
          }),
        }))],
        ["PATCH reorder", () => PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "PATCH",
          body: JSON.stringify({
            action: "reorder", program_id: 1, academic_year: "2026-2027",
            phases: [{ id: 21, expected_revision: 1 }, { id: 22, expected_revision: 1 }],
          }),
        }))],
        ["PATCH replace", () => PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "PATCH",
          body: JSON.stringify({
            action: "replace", program_id: 1, phase_id: 30, expected_revision: 1,
            expected_archiving_phase_id: 21, confirmed: true,
          }),
        }))],
        ["PATCH undo_replacement", () => PATCH(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "PATCH",
          body: JSON.stringify({
            action: "undo_replacement", program_id: 1, phase_id: 30, expected_revision: 2, confirmed: true,
          }),
        }))],
        ["DELETE phase", () => DELETE(new NextRequest("http://localhost/api/holistic-mentorship/phase-plans", {
          method: "DELETE",
          body: JSON.stringify({ program_id: 1, phase_id: 21, expected_revision: 1 }),
        }))],
      ];

      it.each([
        ["program_manager", 2],
        ["program_admin", 2],
        ["teacher", 1],
      ] as const)("denies %s with 403 on Phase Setup GET, impact GETs, and every write action", async (role, level) => {
        const perm = permissionFor(role, level, false);
        const readRequests: Array<[string, () => Promise<Response>]> = [
          ["GET setup", () => GET(new NextRequest(
            "http://localhost/api/holistic-mentorship/phase-plans?program_id=1&academic_year=2026-2027",
          ))],
          ["GET open_impact", () => GET(new NextRequest(
            "http://localhost/api/holistic-mentorship/phase-plans?program_id=1&open_impact_phase_id=16",
          ))],
          ["GET replace_impact", () => GET(new NextRequest(
            "http://localhost/api/holistic-mentorship/phase-plans?program_id=1&replace_impact_phase_id=30",
          ))],
        ];

        for (const [, send] of [...readRequests, ...writeRequests]) {
          mockGetServerSession.mockResolvedValue({ user: { email: perm.email } });
          mockQuery.mockReset();
          mockQuery.mockResolvedValueOnce([perm]).mockResolvedValue([]);
          const response = await send();
          expect(response.status).toBe(403);
        }
        expect(mockWithTransaction).not.toHaveBeenCalled();
      });

      it.each([
        ["admin", 3],
        ["holistic_mentorship_admin", 3],
      ] as const)("allows read_only %s to read Phase Setup and replace-impact counts, while denying every write action with 403", async (role, level) => {
        const perm = permissionFor(role, level, true);

        mockGetServerSession.mockResolvedValue({ user: { email: perm.email } });
        mockQuery.mockReset();
        mockQuery.mockResolvedValueOnce([perm]).mockResolvedValueOnce([]);
        const setupRes = await GET(new NextRequest(
          "http://localhost/api/holistic-mentorship/phase-plans?program_id=1&academic_year=2026-2027",
        ));
        expect(setupRes.status).toBe(200);

        mockQuery.mockReset();
        mockQuery
          .mockResolvedValueOnce([perm])
          .mockResolvedValueOnce([{ id: "21", number: "5", title: "Career Clarity", program_name: "JNV CoE" }])
          .mockResolvedValueOnce([{ submitted_notes: "11", unsubmitted_drafts: "1", follow_up_notes: "8" }]);
        const impactRes = await GET(new NextRequest(
          "http://localhost/api/holistic-mentorship/phase-plans?program_id=1&replace_impact_phase_id=30",
        ));
        expect(impactRes.status).toBe(200);
        expect(await impactRes.json()).toEqual({
          impact: {
            programName: "JNV CoE",
            archiving: {
              id: 21, number: 5, title: "Career Clarity",
              submittedNotes: 11, unsubmittedDrafts: 1, followUpNotes: 8,
            },
          },
        });

        for (const [, send] of writeRequests) {
          mockQuery.mockReset();
          mockQuery.mockResolvedValueOnce([perm]);
          const response = await send();
          expect(response.status).toBe(403);
        }
        expect(mockWithTransaction).not.toHaveBeenCalled();
      });
    });
  });
});
