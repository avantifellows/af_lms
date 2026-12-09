import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AlumniForm from "./AlumniForm";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }));
// The college/branch search has its own test; here it's a plain text box.
vi.mock("./ReferencePicker", () => ({
  default: ({ id, code, onChange }: { id: string; code: string; onChange: (code: string, name: string) => void }) => (
    <input id={id} aria-label={`picker ${id}`} value={code} onChange={(e) => onChange(e.target.value, `Name of ${e.target.value}`)} />
  ),
}));

import { toast } from "sonner";

const fetchMock = vi.fn();
/** The history panel's load while history is off (it then renders nothing). */
const HISTORY_OFF = { enabled: false, entries: [] };
type Ctx = Record<string, unknown>;

function context(overrides: Ctx = {}): Ctx {
  return {
    kind: "new",
    ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "" },
    name: "Ampoli Ram Charan",
    afid: "2632401171",
    program: "JNV CoE",
    school: "JNV Adilabad",
    cohortYear: "2025-2026",
    profile: { user_gender: "Female", student_g12_graduating_year: "2026" },
    alumni: {},
    codeNames: {},
    ...overrides,
  };
}

const PASS_OUT = { kind: "pass-out" as const, id: "86655" };
const ALUMNUS = { kind: "alumnus" as const, id: "8340" };

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

/** GET returns `ctx`; each POST takes the next reply from `posts`. */
function server(ctx: Ctx, posts: Array<ReturnType<typeof json> | Error> = []) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/journey")) return json(HISTORY_OFF);
    if (init?.method !== "POST") return json(ctx);
    const next = posts.shift();
    if (next instanceof Error) throw next;
    return next ?? json({ error: "no reply" }, 500);
  });
}

const select = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "POST");
const postedBody = (i = 0) => JSON.parse(posts()[i][1].body as string);

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.info).mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AlumniForm", () => {
  it("shows the student, their ids and the starting questions", async () => {
    server(context());
    render(<AlumniForm entry={PASS_OUT} />);

    expect(await screen.findByRole("heading", { name: "Ampoli Ram Charan" })).toBeInTheDocument();
    expect(screen.getByText("New alumni entry")).toBeInTheDocument();
    expect(screen.getByText("2632401171")).toBeInTheDocument();
    expect(screen.getByLabelText("Undergraduate (UG) status")).toBeInTheDocument();
    expect(screen.queryByLabelText("Start year")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/alumni/pass-out/86655");
  });

  it("shows why a student couldn't be loaded", async () => {
    fetchMock.mockResolvedValue(json({ error: "Access denied" }, 403));
    render(<AlumniForm entry={PASS_OUT} />);
    expect(await screen.findByText("Access denied")).toBeInTheDocument();
  });

  it("opens the UG section as answers come in, and fills the gap year from a Gap Year status", async () => {
    server(context());
    render(<AlumniForm entry={PASS_OUT} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    select("Undergraduate (UG) status", "Studying");
    expect(screen.getByLabelText("Start year")).toBeInTheDocument();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    select("Current status", "Gap Year");
    expect(screen.getByLabelText<HTMLSelectElement>("Took a gap year?").value).toBe("Yes");
    expect(toast.info).toHaveBeenCalledWith('"Took a gap year?" set to Yes', expect.anything());
  });

  it("blocks impossible answers without sending anything", async () => {
    server(context());
    render(<AlumniForm entry={PASS_OUT} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    select("Undergraduate (UG) status", "Graduated");
    fireEvent.change(screen.getByLabelText("Start year"), { target: { value: "2026" } });
    fireEvent.change(screen.getByLabelText("Graduation year"), { target: { value: "2028" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/fields? needs? fixing/)).toBeInTheDocument();
    expect(screen.getByText(/2028 is in the future/)).toBeInTheDocument();
    expect(posts()).toHaveLength(0);

    // Changing the field clears its error.
    fireEvent.change(screen.getByLabelText("Graduation year"), { target: { value: "2025" } });
    expect(screen.queryByText(/2028 is in the future/)).not.toBeInTheDocument();
  });

  it("asks to confirm unusual answers, can go back, and saves once confirmed", async () => {
    const onSaved = vi.fn();
    server(context(), [json({ ok: true, action: "inserted", alumniId: "8340", changed: ["UG status", "Start year"], notCleared: [] })]);
    render(<AlumniForm entry={PASS_OUT} onSaved={onSaved} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    select("Undergraduate (UG) status", "Studying");
    fireEvent.change(screen.getByLabelText("Start year"), { target: { value: "2025" } });
    expect(screen.getByText(/You'll be asked to confirm/)).toBeInTheDocument();
    expect(screen.getByText(/1 answer to confirm/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("This answer looks unusual");
    fireEvent.click(screen.getByRole("button", { name: "Go back and fix" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: /Yes, it's correct/ }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(postedBody()).toEqual({
      values: { ug_status: "Studying", start_year_ug: "2025" },
      confirmed: ["ug-before-g12"],
    });
    expect(toast.success).toHaveBeenCalledWith(
      "Added to the alumni table — Ampoli Ram Charan",
      expect.objectContaining({ description: "alumni_id 8340 · 2 fields written." }),
    );
    // Reloads the record after saving — the pass-out is now alumnus 8340.
    await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith("/api/alumni/8340"));
  });

  it("clears a saved answer once the person confirms in the clear dialog, and says so", async () => {
    server(
      context({
        kind: "edit", ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" }, version: "v1",
        alumni: { ug_status: "Studying", college_id_ug: "C-1269", branch_id_ug: "B-12" },
        codeNames: { college_id_ug: "R V College Of Engineering", branch_id_ug: "Computer Science" },
      }),
      [json({ ok: true, action: "updated", alumniId: "8340", changed: [], cleared: ["College (UG)"], notCleared: [], version: "v2", remark: "College ID not found" })],
    );
    render(<AlumniForm entry={ALUMNUS} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    fireEvent.change(screen.getByLabelText("picker f-college_id_ug"), { target: { value: "" } });
    select("Call remark", "College ID not found");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Clear this saved answer?");
    expect(screen.getByRole("list", { name: "Answers to clear" })).toHaveTextContent("College (UG): R V College Of Engineering → blank");
    // The branch that goes with it stays, and is named.
    expect(dialog).toHaveTextContent("Stays on record: Branch (UG): Computer Science. Blank it too if wrong.");
    // Focus starts on Go back, so Enter doesn't clear.
    expect(screen.getByRole("button", { name: "Go back" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Clear and save" }));

    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(postedBody()).toMatchObject({ values: { college_id_ug: "" }, confirmed: ["clear:college_id_ug"] });
    // With a remark too, the message still lists what was cleared.
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(
      "Updated in the alumni table — Ampoli Ram Charan",
      expect.objectContaining({ description: "alumni_id 8340 Cleared: College (UG). Remark: College ID not found." }),
    ));
  });

  it("shows warnings the server asks to confirm", async () => {
    server(context(), [json({ error: "confirm", warnings: [{ id: "x", level: "warning", field: "ug_status", fields: [], message: "Server says check this." }] }, 409)]);
    render(<AlumniForm entry={PASS_OUT} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });
    select("Undergraduate (UG) status", "Studying");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Server says check this.")).toBeInTheDocument();
  });

  it("keeps every confirmed warning when the server asks about another one", async () => {
    const warning = (id: string) => ({ id, level: "warning", field: "ug_status", fields: [], message: `Check ${id}.` });
    server(context(), [
      json({ error: "confirm", warnings: [warning("a")] }, 409),
      json({ error: "confirm", warnings: [warning("b")] }, 409),
      json({ ok: true, action: "inserted", alumniId: "8340", changed: ["UG status"], notCleared: [] }),
    ]);
    render(<AlumniForm entry={PASS_OUT} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });
    select("Undergraduate (UG) status", "Studying");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Check a.");
    fireEvent.click(screen.getByRole("button", { name: /Yes, it's correct/ }));
    await screen.findByText("Check b.");
    fireEvent.click(screen.getByRole("button", { name: /Yes, it's correct/ }));
    await waitFor(() => expect(posts()).toHaveLength(3));
    expect(postedBody(2).confirmed).toEqual(["a", "b"]);
  });

  it("sends back the version it loaded when editing an alumnus", async () => {
    server(context({ kind: "edit", ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" }, version: "v1" }), [
      json({ ok: true, action: "updated", alumniId: "8340", changed: ["UG status"], notCleared: [] }),
    ]);
    render(<AlumniForm entry={ALUMNUS} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });
    select("Undergraduate (UG) status", "Studying");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(postedBody().version).toBe("v1");
  });

  it("has no call remark for view-only access", async () => {
    server(context({ kind: "edit", ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" }, version: "v1" }));
    render(<AlumniForm entry={ALUMNUS} canEdit={false} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });
    expect(screen.queryByLabelText("Call remark")).not.toBeInTheDocument();
  });

  it("sends a call remark; Other needs its text first", async () => {
    server(
      context({ kind: "edit", ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" }, version: "v1" }),
      [json({ ok: true, action: "updated", alumniId: "8340", changed: [], notCleared: [], version: "v2", remark: "Other: Moved abroad" })],
    );
    render(<AlumniForm entry={ALUMNUS} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    select("Call remark", "Other");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Write the remark.")).toBeInTheDocument();
    expect(posts()).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Remark"), { target: { value: "Moved abroad" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(postedBody().remark).toEqual({ option: "Other", details: "Moved abroad" });
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Remark saved/), expect.anything()));
    // A remark alone leaves the record's version as it was; the history still reloads.
    const historyLoads = () => fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/journey")).length;
    await waitFor(() => expect(historyLoads()).toBe(2));
  });

  it("shows the last remark as text beside an empty box; it is saved again only via Same as last call", async () => {
    const edit = context({
      kind: "edit", ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" }, version: "v1",
      alumni: { ug_status: "Studying" },
      lastRemark: { option: "College ID not found", details: "RV University Mysore", on: "2026-12-08", by: "shweta@x" },
    });
    const saved = json({ ok: true, action: "updated", alumniId: "8340", changed: ["Undergraduate (UG) status"], notCleared: [], version: "v2" });
    server(edit, [saved, saved]);
    render(<AlumniForm entry={ALUMNUS} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    const last = () => screen.getByText("Last remark:").parentElement!;
    expect(last()).toHaveTextContent("College ID not found: RV University Mysore");
    expect(last()).toHaveTextContent("shweta@x");
    expect(screen.getByLabelText("Call remark")).toHaveValue("");

    select("Undergraduate (UG) status", "Graduated");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(postedBody()).not.toHaveProperty("remark");

    fireEvent.click(await screen.findByRole("button", { name: "Same as last call" }));
    expect(screen.getByLabelText("Call remark")).toHaveValue("College ID not found");
    expect(screen.getByLabelText("Details")).toHaveValue("RV University Mysore");
    select("Undergraduate (UG) status", "Studying");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(postedBody(1).remark).toEqual({ option: "College ID not found", details: "RV University Mysore" });
  });

  it("version history: opens on the right, shows an old version read-only with its changes marked, and restores it", async () => {
    const edit = context({
      kind: "edit",
      ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" },
      version: "v2",
      alumni: { ug_status: "Graduated", current_status: "Employed" },
    });
    const entries = [
      {
        id: "9", reportedOn: "2026-11-20", recordedAt: "2026-11-20T05:00:00Z", source: "call", recordedBy: "b@x", notes: "",
        changes: [{ column: "ug_status", label: "Undergraduate (UG) status", before: "Studying", after: "Graduated" }],
        matchesCurrent: true, values: { ug_status: "Graduated", current_status: "Employed" }, names: {},
      },
      {
        id: "4", reportedOn: "2026-06-10", recordedAt: "2026-06-10T05:00:00Z", source: "call", recordedBy: "a@x", notes: "Updated by student",
        changes: [{ column: "ug_status", label: "Undergraduate (UG) status", before: "", after: "Studying" }],
        matchesCurrent: false, values: { ug_status: "Studying", current_status: "Studying" }, names: {},
      },
    ];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/journey/revert")) return json({ ok: true, changed: ["Undergraduate (UG) status"] });
      if (url.endsWith("/journey")) return json({ enabled: true, entries });
      return init?.method === "POST" ? json({ error: "no" }, 500) : json(edit);
    });
    render(<AlumniForm entry={ALUMNUS} />);
    // Something typed and not saved yet.
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });
    select("Current status", "Seeking Work");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /History/ }));
    expect(screen.getByRole("dialog", { name: "Version history" })).toBeInTheDocument();
    fireEvent.click(screen.getByText("“Updated by student”").closest("button")!);

    // The form now shows that version, read-only, with its change marked.
    expect(await screen.findByText(/Viewing the record as it was on/)).toBeInTheDocument();
    const ug = screen.getByLabelText<HTMLSelectElement>(/Undergraduate \(UG\) status/);
    expect(ug.value).toBe("Studying");
    expect(ug).toBeDisabled();
    expect(screen.getByText("changed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Restore this version/ }));
    expect(screen.getByText(/Your unsaved changes in the form will be lost/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/Restored the record of/), expect.anything()));
    const [, init] = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/journey/revert"))!;
    expect(JSON.parse(init.body)).toEqual({ journeyId: "4", version: "v2" });
    // Back on the current record, with nothing left over from before the restore.
    expect(await screen.findByRole("button", { name: "Save changes" })).toBeInTheDocument();
    expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
  });

  it("contact: asks before replacing, sends what it showed, closes the confirm when the save fails, and doesn't resend a contact that was saved", async () => {
    const edit = context({
      kind: "edit",
      ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" },
      version: "v2",
      profile: { ...context().profile as object, user_phone: "9812345678", user_whatsapp_phone: "9603239393", user_email: "" },
      alumni: { ug_status: "Studying", current_status: "Studying" },
    });
    server(edit, [
      json({ error: "Couldn't save this call to the history. Try again. The contact details were saved.", contactSaved: { whatsapp_phone: "9798765432" } }, 502),
      json({ error: "Nothing changed from the alumni record." }, 400),
    ]);
    render(<AlumniForm entry={ALUMNUS} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    fireEvent.change(screen.getByLabelText("WhatsApp"), { target: { value: "9798765432" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    // Asked in the form, before anything is sent.
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Replace WhatsApp 9603239393 with 9798765432?");
    expect(posts()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Yes, it's correct/ }));

    expect(await screen.findByText(/The contact details were saved/)).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(postedBody(0)).toMatchObject({
      contact: { whatsapp_phone: "9798765432" },
      contactBefore: { phone: "9812345678", whatsapp_phone: "9603239393", email: "" },
      confirmed: ["contact-replace-whatsapp_phone"],
    });
    // The saved number now counts as on record: no "changed" mark, and a retry doesn't send it again.
    expect(screen.getByLabelText("WhatsApp")).toHaveValue("9798765432");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(postedBody(1)).not.toHaveProperty("contact");
  });

  it("history: the newest version opens when it changed contact details, to put them back", async () => {
    const edit = context({
      kind: "edit",
      ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" },
      version: "v2",
      profile: { ...context().profile as object, user_whatsapp_phone: "9603239394" },
      alumni: { current_status: "Studying" },
    });
    const entries = [{
      id: "26", reportedOn: "2026-12-01", recordedAt: "2026-12-01T11:00:00Z", source: "call", recordedBy: "a@x",
      notes: "Contact: WhatsApp 9603239393 → 9603239394", changes: [], matchesCurrent: true,
      values: { current_status: "Studying" }, names: {},
    }];
    fetchMock.mockImplementation(async (url: string) => (url.endsWith("/journey") ? json({ enabled: true, entries }) : json(edit)));
    render(<AlumniForm entry={ALUMNUS} />);
    fireEvent.click(await screen.findByRole("button", { name: /History/ }));
    fireEvent.click(screen.getByText("“Contact: WhatsApp 9603239393 → 9603239394”").closest("button")!);
    expect(await screen.findByRole("button", { name: /Put back 9603239393/ })).toBeInTheDocument();
  });

  it("sends the reloaded version after a save, not its own (someone may have saved since)", async () => {
    const edit = (version: string) =>
      context({ kind: "edit", ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" }, version });
    const loads = [edit("v1"), edit("v3")];
    const replies = [
      json({ ok: true, action: "updated", alumniId: "8340", changed: ["UG status"], notCleared: [], version: "v2" }),
      json({ ok: true, action: "updated", alumniId: "8340", changed: ["UG status"], notCleared: [], version: "v4" }),
    ];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/journey")) return json(HISTORY_OFF);
      return init?.method === "POST" ? replies.shift() : json(loads.shift());
    });
    render(<AlumniForm entry={ALUMNUS} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    select("Undergraduate (UG) status", "Studying");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    // The reload brings someone else's later save (v3).
    await waitFor(() => expect(loads).toHaveLength(0));
    await waitFor(() => expect(screen.getByLabelText<HTMLSelectElement>("Undergraduate (UG) status").value).toBe(""));

    select("Undergraduate (UG) status", "Graduated");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(postedBody(0).version).toBe("v1");
    expect(postedBody(1).version).toBe("v3");
  });

  it("sends the version its save returned when saving again before the reload lands", async () => {
    const edit = context({ kind: "edit", ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" }, version: "v1" });
    let finishReload: (reply: unknown) => void = () => {};
    let gets = 0;
    const replies = [
      json({ ok: true, action: "updated", alumniId: "8340", changed: ["UG status"], notCleared: [], version: "v2" }),
      json({ ok: true, action: "updated", alumniId: "8340", changed: ["UG status"], notCleared: [], version: "v3" }),
    ];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/journey")) return json(HISTORY_OFF);
      if (init?.method === "POST") return replies.shift();
      // The first load answers at once; the reload after the save hangs.
      return gets++ === 0 ? json(edit) : new Promise((resolve) => (finishReload = resolve));
    });
    render(<AlumniForm entry={ALUMNUS} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    select("Undergraduate (UG) status", "Studying");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(gets).toBe(2));

    select("Undergraduate (UG) status", "Graduated");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(postedBody(1).version).toBe("v2");
    await act(async () => finishReload(json(edit)));
  });

  it("has no Save for view-only access", async () => {
    server(context());
    render(<AlumniForm entry={PASS_OUT} canEdit={false} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.getByText(/View only/)).toBeInTheDocument();
  });

  it("shows the server's errors, and a connection problem", async () => {
    server(context(), [
      json({ error: "Some fields need fixing.", fieldErrors: { ug_status: "Server rejected this." } }, 400),
      new Error("offline"),
    ]);
    render(<AlumniForm entry={PASS_OUT} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });
    select("Undergraduate (UG) status", "Studying");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Server rejected this.")).toBeInTheDocument();

    select("Undergraduate (UG) status", "Graduated");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(await screen.findByText(/Check your connection/)).toBeInTheDocument();
  });

  it("narrows the degree list to the branch and flags a degree that doesn't fit", async () => {
    server(context({ alumni: { ug_status: "Studying", branch_id_ug: "CSIT057" }, codeNames: { branch_id_ug: "Computer Science" } }));
    render(<AlumniForm entry={PASS_OUT} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    const degree = screen.getByLabelText<HTMLSelectElement>("Degree");
    const options = [...degree.options].map((o) => o.value);
    expect(options).toContain("BTech/BE");
    expect(options).not.toContain("MBBS");
    expect(screen.getByText("Showing degrees that fit Computer Science.")).toBeInTheDocument();

    // Pick a degree that fits, then change the branch to one it doesn't fit.
    fireEvent.change(screen.getByLabelText("Degree"), { target: { value: "BTech/BE" } });
    fireEvent.change(screen.getByLabelText("picker f-branch_id_ug"), { target: { value: "MBBS" } });
    expect(screen.getByText(/Doesn't match the branch/)).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "BTech/BE (doesn't fit the branch)" })).toBeInTheDocument();
  });

  it("explains an old record: notes, values that no longer fit, and off-list values", async () => {
    server(
      context({
        kind: "edit",
        ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" },
        alumni: {
          ug_status: "Gap Year",
          college_id_ug: "C-19609",
          degree_ug: "BTech/BE",
          branch_id_ug: "ELEC067",
          start_year_ug: "2013",
          year_of_graduation_ug: "2022",
          contact_status: "Old status",
        },
        codeNames: { college_id_ug: "Nalla Malla Reddy" },
        profile: { student_g12_graduating_year: "2012" },
      }),
    );
    render(<AlumniForm entry={ALUMNUS} />);

    expect(await screen.findByText("Edit alumni record")).toBeInTheDocument();
    expect(screen.getByText(/Clearing a saved answer removes it once you confirm/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
    expect(screen.getAllByText(/stays on record/).length).toBeGreaterThan(0);
    // UG years don't apply to a Gap Year status, so they aren't checked (only noted as staying on record).
    expect(screen.queryByText(/On record: BTech\/BE takes 4 years/)).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Old status (current value, not in list)" })).toBeInTheDocument();
  });

  it("notes an impossible pair already on record without blocking the save", async () => {
    server(
      context({
        kind: "edit",
        ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" },
        alumni: { ug_status: "Graduated", degree_ug: "BTech/BE", start_year_ug: "2013", year_of_graduation_ug: "2022" },
        profile: { student_g12_graduating_year: "2012" },
      }),
    );
    render(<AlumniForm entry={ALUMNUS} />);
    expect(await screen.findByText(/On record: BTech\/BE takes 4 years/)).toBeInTheDocument();
  });

  it("lets a newly typed value that no longer fits be cleared", async () => {
    server(context());
    render(<AlumniForm entry={PASS_OUT} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    select("Undergraduate (UG) status", "Studying");
    fireEvent.change(screen.getByLabelText("Start year"), { target: { value: "2026" } });
    select("Undergraduate (UG) status", "Gap Year");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByLabelText("Start year")).not.toBeInTheDocument();
  });

  it("puts a saved value back, not blank, when a typed change no longer fits", async () => {
    server(context({
      kind: "edit", ids: { enrollmentUserId: "86655", studentId: "86544", alumniId: "8340" }, version: "v1",
      alumni: { ug_status: "Studying", start_year_ug: "2022" },
    }));
    render(<AlumniForm entry={ALUMNUS} />);
    await screen.findByRole("heading", { name: "Ampoli Ram Charan" });

    fireEvent.change(screen.getByLabelText("Start year"), { target: { value: "2023" } });
    select("Undergraduate (UG) status", "Gap Year");
    fireEvent.click(screen.getByRole("button", { name: "Undo change" }));
    expect(screen.getByLabelText("Start year")).toHaveValue(2022);
    expect(screen.getByText(/It stays on record unless you clear it/)).toBeInTheDocument();
  });
});
