import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import SortableTable, { type SortableColumn } from "./SortableTable";

// The shared NVS table behaviour (#553, PF-A7, PF-A8). Rows are made up.
interface Row {
  name: string;
  group: string;
  score: number | null;
  note: string | null;
}

const columns: SortableColumn<Row>[] = [
  { key: "name", header: "Name", rowHeader: true, defaultDirection: "ascending", sortValue: (row) => row.name, cell: (row) => row.name },
  { key: "score", header: "Score", sortValue: (row) => row.score, cell: (row) => (row.score == null ? "—" : `${row.score}%`) },
];

const ROWS: Row[] = [
  { name: "Bina", group: "Grade 11", score: 40, note: null },
  { name: "Asha", group: "Grade 12", score: null, note: "Absent" },
  { name: "Chitra", group: "Grade 11", score: 90, note: null },
  { name: "Dev", group: "Grade 12", score: 10, note: null },
];

function renderTable(rows = ROWS, groupOf?: (row: Row) => string) {
  return render(
    <SortableTable
      label="People"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.name}
      card={(row) => <p>{row.name} card</p>}
      howToRead={<p>Score: marks ÷ maximum.</p>}
      groupOf={groupOf}
      rowMessage={(row) => row.note}
    />,
  );
}

const table = () => screen.getByRole("table", { name: "People" });
const names = () => within(table()).getAllByRole("rowheader").map((cell) => cell.textContent);
const header = (name: string) => within(table()).getByRole("columnheader", { name });

describe("SortableTable", () => {
  it("keeps the rows' own order until a header is clicked", () => {
    renderTable();

    expect(names()).toEqual(["Bina", "Asha", "Chitra", "Dev"]);
    expect(header("Score")).toHaveAttribute("aria-sort", "none");
  });

  it("sorts high to low on the first click and low to high on the second, rows with no value last both ways", async () => {
    const user = userEvent.setup();
    renderTable();

    await user.click(within(header("Score")).getByRole("button"));
    expect(names()).toEqual(["Chitra", "Bina", "Dev", "Asha"]);
    expect(header("Score")).toHaveAttribute("aria-sort", "descending");
    expect(header("Score")).toHaveTextContent("↓");

    await user.click(within(header("Score")).getByRole("button"));
    expect(names()).toEqual(["Dev", "Bina", "Chitra", "Asha"]);
    expect(header("Score")).toHaveAttribute("aria-sort", "ascending");
    expect(header("Score")).toHaveTextContent("↑");
  });

  it("sorts a text column A to Z first (ascending ↑) and Z to A second (descending ↓), moving the arrow to the clicked column", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(within(header("Score")).getByRole("button"));

    await user.click(within(header("Name")).getByRole("button"));

    expect(names()).toEqual(["Asha", "Bina", "Chitra", "Dev"]);
    expect(header("Score")).toHaveAttribute("aria-sort", "none");
    expect(header("Name")).toHaveAttribute("aria-sort", "ascending");
    expect(header("Name")).toHaveTextContent("↑");

    await user.click(within(header("Name")).getByRole("button"));

    expect(names()).toEqual(["Dev", "Chitra", "Bina", "Asha"]);
    expect(header("Name")).toHaveAttribute("aria-sort", "descending");
    expect(header("Name")).toHaveTextContent("↓");
  });

  it("sorts inside groups, keeping the groups in their order", async () => {
    const user = userEvent.setup();
    renderTable(ROWS, (row) => row.group);

    await user.click(within(header("Score")).getByRole("button"));

    // Grade 11 first (its first row came first), then Grade 12.
    expect(names()).toEqual(["Chitra", "Bina", "Dev", "Asha"]);
    await user.click(within(header("Score")).getByRole("button"));
    expect(names()).toEqual(["Bina", "Chitra", "Dev", "Asha"]);
  });

  it("shows a row's message across the value columns", () => {
    renderTable();

    const asha = within(table()).getByRole("rowheader", { name: "Asha" }).closest("tr")!;
    expect(within(asha).getByRole("cell")).toHaveTextContent("Absent");
    expect(within(asha).getByRole("cell")).toHaveAttribute("colspan", "1");
  });

  it("keeps How to read this table collapsed until opened", async () => {
    const user = userEvent.setup();
    renderTable();
    const details = screen.getByText("How to read this table").closest("details")!;

    expect(details).not.toHaveAttribute("open");
    await user.click(screen.getByText("How to read this table"));
    expect(details).toHaveAttribute("open");
  });

  it("lists the same rows as cards, in the same order, for phones", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(within(header("Score")).getByRole("button"));

    const cards = within(screen.getByRole("list", { name: "People" })).getAllByRole("listitem");
    expect(cards.map((card) => card.textContent)).toEqual(["Chitra card", "Bina card", "Dev card", "Asha card"]);
  });

  it("scrolls horizontally inside its desktop wrapper on narrow screens", () => {
    renderTable();

    expect(table().parentElement).toHaveClass("hidden", "sm:block", "overflow-x-auto");
  });

  it("lets phones choose a sort column, toggle direction, and reset to default order", async () => {
    const user = userEvent.setup();
    renderTable();
    const cardTexts = () =>
      within(screen.getByRole("list", { name: "People" }))
        .getAllByRole("listitem")
        .map((card) => card.textContent);
    const sortSelect = screen.getByRole("combobox", { name: "Sort People by" });

    // Choosing a numeric column defaults to High → Low.
    await user.selectOptions(sortSelect, "score");
    expect(cardTexts()).toEqual(["Chitra card", "Bina card", "Dev card", "Asha card"]);
    const toggle = screen.getByRole("button", { name: "Sort Score ascending" });
    expect(toggle).toHaveTextContent("↓High → Low");

    // Toggling switches to Low → High.
    await user.click(toggle);
    expect(cardTexts()).toEqual(["Dev card", "Bina card", "Chitra card", "Asha card"]);
    expect(screen.getByRole("button", { name: "Sort Score descending" })).toHaveTextContent("↑Low → High");

    // Choosing a text column defaults to A → Z and toggles to Z → A.
    await user.selectOptions(sortSelect, "name");
    expect(cardTexts()).toEqual(["Asha card", "Bina card", "Chitra card", "Dev card"]);
    const textToggle = screen.getByRole("button", { name: "Sort Name descending" });
    expect(textToggle).toHaveTextContent("↑A → Z");

    await user.click(textToggle);
    expect(cardTexts()).toEqual(["Dev card", "Chitra card", "Bina card", "Asha card"]);
    expect(screen.getByRole("button", { name: "Sort Name ascending" })).toHaveTextContent("↓Z → A");

    // Resetting returns to original row order and hides the direction toggle.
    await user.selectOptions(sortSelect, "");
    expect(cardTexts()).toEqual(["Bina card", "Asha card", "Chitra card", "Dev card"]);
    expect(screen.queryByRole("button", { name: /^Sort / })).not.toBeInTheDocument();
  });
});
