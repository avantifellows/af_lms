// The shared table behaviour of every NVS Performance table (#553, PF-A7,
// PF-A8): every column header sorts (an action column, such as Open, has no
// header and doesn't) — the first click high → low, the second
// low → high, with an arrow (text columns go A → Z first); rows with no value
// stay at the bottom either way; a grouped table sorts inside its groups and
// keeps the groups in their order. A collapsed "How to read this table" sits
// above it. Below `sm` the same rows, in the same order, are a list of cards,
// so the table never scrolls sideways. A table can open a row in place: rows
// it gives after a row sit under it and never change the order.
import { Fragment, useState, type ReactNode } from "react";

import { Card } from "@/components/ui";

export interface SortableColumn<Row> {
  key: string;
  header: string;
  /** What the column sorts on; null sorts last both ways. A column without one (an action) doesn't sort. */
  sortValue?: (row: Row) => number | string | null;
  cell: (row: Row) => ReactNode;
  /** The column that names the row (`<th scope="row">`). */
  rowHeader?: boolean;
  className?: string;
}

type Direction = "descending" | "ascending";
export interface SortState {
  key: string;
  direction: Direction;
}

/** Compares two values for a direction; nulls last either way. */
function compare(a: number | string | null, b: number | string | null, direction: Direction): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1;
  // Numbers high → low first; text A → Z first.
  const firstWay =
    typeof a === "number" && typeof b === "number" ? b - a : String(a).localeCompare(String(b));
  return direction === "descending" ? firstWay : -firstWay;
}

/** The rows in the chosen order; a grouped table sorts inside each group (groups keep their order). */
function sortRows<Row>(
  rows: Row[],
  column: SortableColumn<Row> | undefined,
  direction: Direction,
  groupOf?: (row: Row) => string,
): Row[] {
  const sortValue = column?.sortValue;
  if (!sortValue) return rows;
  const groupIndex = new Map<string, number>();
  if (groupOf) for (const row of rows) if (!groupIndex.has(groupOf(row))) groupIndex.set(groupOf(row), groupIndex.size);
  return rows
    .map((row, index) => ({ row, index }))
    .sort(
      (a, b) =>
        (groupOf ? groupIndex.get(groupOf(a.row))! - groupIndex.get(groupOf(b.row))! : 0) ||
        compare(sortValue(a.row), sortValue(b.row), direction) ||
        a.index - b.index,
    )
    .map(({ row }) => row);
}

/** How to read Accuracy and Attempt rate on a paper's tables. */
export function AccuracyHelp() {
  return (
    <p>
      <strong>Accuracy</strong>: correct answers ÷ questions attempted. <strong>Attempt rate</strong>: questions attempted ÷ questions on the paper.
    </p>
  );
}

/** How to sort a table, the last line of its How to read. */
export function SortHelp() {
  return <p>Click a column heading to sort: high to low first, then low to high.</p>;
}

export function HowToRead({ children }: { children: ReactNode }) {
  return (
    <details className="text-sm text-text-secondary">
      <summary className="cursor-pointer font-medium text-text-primary">How to read this table</summary>
      <div className="mt-2 space-y-1">{children}</div>
    </details>
  );
}

/** A table's sort: none until a header is clicked; the first click high → low, the second low → high. */
export function useTableSort() {
  const [sort, setSort] = useState<SortState | null>(null);
  const onSort = (key: string) =>
    setSort((current) =>
      current?.key === key && current.direction === "descending"
        ? { key, direction: "ascending" }
        : { key, direction: "descending" },
    );
  return { sort, onSort };
}

/** The rows sorted by the column the sort names (unsorted when none). */
export function sortedBy<Row>(rows: Row[], columns: SortableColumn<Row>[], sort: SortState | null, groupOf?: (row: Row) => string) {
  return sortRows(rows, columns.find((column) => column.key === sort?.key), sort?.direction ?? "descending", groupOf);
}

/** A column header: a sort button with its arrow, or, for an action column, a hidden name. */
export function SortHeader<Row>({ column, sort, onSort }: { column: SortableColumn<Row>; sort: SortState | null; onSort: (key: string) => void }) {
  const direction = sort?.key === column.key ? sort.direction : undefined;
  if (!column.sortValue) {
    return (
      <th scope="col" className="py-2 pr-3 align-bottom font-medium">
        <span className="sr-only">{column.header}</span>
      </th>
    );
  }
  return (
    <th scope="col" aria-sort={direction ?? "none"} className="py-2 pr-3 align-bottom font-medium">
      <button
        type="button"
        onClick={() => onSort(column.key)}
        className="inline-flex items-end gap-1 text-left uppercase tracking-wide hover:text-text-primary"
      >
        {column.header}
        <span aria-hidden="true" className="w-3 shrink-0">
          {direction === "descending" ? "↓" : direction === "ascending" ? "↑" : ""}
        </span>
      </button>
    </th>
  );
}

export default function SortableTable<Row>({
  label,
  columns,
  rows,
  rowKey,
  card,
  howToRead,
  groupOf,
  rowMessage,
  sort: controlledSort,
  onSort: controlledOnSort,
  afterRow,
  rowClassName,
}: {
  /** The table's accessible name (and its card list's). */
  label: string;
  columns: SortableColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string;
  /** One row as a card, for phones. */
  card: (row: Row) => ReactNode;
  howToRead: ReactNode;
  groupOf?: (row: Row) => string;
  /** A message shown across the value columns in place of the row's values (such as "No students attempted"). */
  rowMessage?: (row: Row) => string | null;
  /** The sort, when the caller keeps it (`useTableSort`), such as to save the rows in the order shown. */
  sort?: SortState | null;
  onSort?: (key: string) => void;
  /** Table rows shown under a row (an opened row's parts); they don't sort. */
  afterRow?: (row: Row) => ReactNode;
  /** Extra classes for a table row, such as a highlight (a card marks it in its own content). */
  rowClassName?: (row: Row) => string | undefined;
}) {
  const ownSort = useTableSort();
  const sort = controlledOnSort ? (controlledSort ?? null) : ownSort.sort;
  const onSort = controlledOnSort ?? ownSort.onSort;
  const sorted = sortedBy(rows, columns, sort, groupOf);
  const headerColumns = columns.filter((column) => column.rowHeader);
  const valueColumns = columns.filter((column) => !column.rowHeader);

  const cellFor = (column: SortableColumn<Row>, row: Row) =>
    column.rowHeader ? (
      <th key={column.key} scope="row" className={`py-2 pr-3 text-left font-medium text-text-primary ${column.className ?? ""}`}>
        {column.cell(row)}
      </th>
    ) : (
      <td key={column.key} className={`py-2 pr-3 font-mono text-text-primary ${column.className ?? ""}`}>
        {column.cell(row)}
      </td>
    );

  return (
    <div className="space-y-3">
      <HowToRead>{howToRead}</HowToRead>

      <ul aria-label={label} className="space-y-2 sm:hidden">
        {sorted.map((row) => (
          <li key={rowKey(row)}>
            <Card elevation="sm" className="space-y-1 p-3">
              {card(row)}
            </Card>
          </li>
        ))}
      </ul>

      <div className="hidden sm:block">
        <table aria-label={label} className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-text-muted">
              {columns.map((column) => (
                <SortHeader key={column.key} column={column} sort={sort} onSort={onSort} />
              ))}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row) => {
              const message = rowMessage?.(row) ?? null;
              return (
                <Fragment key={rowKey(row)}>
                  <tr className={`border-b border-border last:border-0 ${rowClassName?.(row) ?? ""}`}>
                    {headerColumns.map((column) => cellFor(column, row))}
                    {message == null ? (
                      valueColumns.map((column) => cellFor(column, row))
                    ) : (
                      <td colSpan={valueColumns.length} className="py-2 pr-3 text-text-muted">
                        {message}
                      </td>
                    )}
                  </tr>
                  {afterRow?.(row)}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
