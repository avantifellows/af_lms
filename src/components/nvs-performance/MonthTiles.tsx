// The tiles of the NVS Performance tab (#553): the whole-school month's
// (PF-B1) and a Paper's (PF-B2), each with a line per ticked Compare option
// (PF-B3). Every figure comes from the rules module; these components only
// format.
import { Card } from "@/components/ui";
import {
  durationText,
  monthName,
  percentText,
  type NvsMonthTiles,
  type NvsPaperTiles,
  type NvsPreviousMonth,
  type NvsPreviousSitting,
} from "@/lib/nvs-performance-rules";

/** One Compare line under every tile: another group's figures, or why there are none. */
export type TileComparison<T> = { label: string; tiles: T } | { label: string; none: string };

/** Compare → Previous on the whole-school tiles: last month with results, or "No earlier month". */
export function previousMonthComparison(previous: NvsPreviousMonth | null): TileComparison<NvsMonthTiles> {
  return previous == null
    ? { label: "Previous", none: "No earlier month" }
    : { label: `Previous (${monthName(previous.month)})`, tiles: previous.tiles };
}

/** Compare → Previous on a Paper's tiles: its previous sitting, or "First sitting". */
export function previousSittingComparison(previous: NvsPreviousSitting | null): TileComparison<NvsPaperTiles> {
  return previous == null
    ? { label: "Previous", none: "First sitting" }
    : { label: `Previous (${monthName(previous.month)})`, tiles: previous.tiles };
}

interface TileSpec<T> {
  name: string;
  value: (tiles: T) => string;
  note?: (tiles: T) => string;
}

const FIGURE_TILES: TileSpec<Omit<NvsPaperTiles, "attempted">>[] = [
  { name: "Average score", value: (tiles) => percentText(tiles.score) },
  { name: "Accuracy", value: (tiles) => percentText(tiles.accuracy) },
  { name: "Attempt rate", value: (tiles) => percentText(tiles.attemptRate) },
  { name: "Time spent", value: (tiles) => durationText(tiles.timeSpent) },
];

const MONTH_TILES: TileSpec<NvsMonthTiles>[] = [
  {
    name: "Attempted",
    value: (tiles) => percentText(tiles.base === 0 ? null : tiles.attempted / tiles.base),
    note: (tiles) => `${tiles.attempted} of ${tiles.base} enrolled`,
  },
  ...FIGURE_TILES,
];

/** A Paper's tiles: the same five, Attempted a plain count ("29"). */
const PAPER_TILES: TileSpec<NvsPaperTiles>[] = [{ name: "Attempted", value: (tiles) => String(tiles.attempted) }, ...FIGURE_TILES];

function comparisonText<T>(spec: TileSpec<T>, comparison: TileComparison<T>): string {
  if ("none" in comparison) return `${comparison.label}: ${comparison.none}`;
  const value = spec.value(comparison.tiles);
  const note = spec.note?.(comparison.tiles);
  return `${comparison.label}: ${note ? `${value} · ${note}` : value}`;
}

function Tiles<T>({ specs, tiles, comparisons }: { specs: TileSpec<T>[]; tiles: T; comparisons: TileComparison<T>[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {specs.map((spec) => (
        <section key={spec.name} aria-label={spec.name}>
          <Card elevation="sm" className="h-full p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-text-muted">{spec.name}</p>
            {/* Numbers in font-mono (style guide). */}
            <p className="mt-1 font-mono text-2xl font-bold text-text-primary">{spec.value(tiles)}</p>
            {spec.note && <p className="font-mono text-xs text-text-secondary">{spec.note(tiles)}</p>}
            {comparisons.map((comparison) => (
              <p key={comparison.label} className="mt-1 text-xs text-text-muted">
                {comparisonText(spec, comparison)}
              </p>
            ))}
          </Card>
        </section>
      ))}
    </div>
  );
}

export default function MonthTiles({ tiles, comparisons = [] }: { tiles: NvsMonthTiles; comparisons?: TileComparison<NvsMonthTiles>[] }) {
  return <Tiles specs={MONTH_TILES} tiles={tiles} comparisons={comparisons} />;
}

export function PaperTiles({ tiles, comparisons = [] }: { tiles: NvsPaperTiles; comparisons?: TileComparison<NvsPaperTiles>[] }) {
  return <Tiles specs={PAPER_TILES} tiles={tiles} comparisons={comparisons} />;
}
