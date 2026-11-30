// The tiles of the NVS Performance tab (#553): the whole-school month's
// (PF-B1) and a Paper's (PF-B2). Every figure comes from the rules module;
// these components only format.
import { Card } from "@/components/ui";
import { durationText, percentText, type NvsMonthTiles, type NvsPaperTiles } from "@/lib/nvs-performance-rules";

function Tile({ name, value, note }: { name: string; value: string; note?: string }) {
  return (
    <section aria-label={name}>
      <Card elevation="sm" className="h-full p-4">
        <p className="text-xs font-medium uppercase tracking-wide text-text-muted">{name}</p>
        {/* Numbers in font-mono (style guide). */}
        <p className="mt-1 font-mono text-2xl font-bold text-text-primary">{value}</p>
        {note && <p className="font-mono text-xs text-text-secondary">{note}</p>}
      </Card>
    </section>
  );
}

export default function MonthTiles({ tiles }: { tiles: NvsMonthTiles }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Tile
        name="Attempted"
        value={percentText(tiles.base === 0 ? null : tiles.attempted / tiles.base)}
        note={`${tiles.attempted} of ${tiles.base} enrolled`}
      />
      <Tile name="Average score" value={percentText(tiles.score)} />
      <Tile name="Accuracy" value={percentText(tiles.accuracy)} />
      <Tile name="Attempt rate" value={percentText(tiles.attemptRate)} />
      <Tile name="Time spent" value={durationText(tiles.timeSpent)} />
    </div>
  );
}

/** A Paper's tiles: the same five, Attempted a plain count ("29"). */
export function PaperTiles({ tiles }: { tiles: NvsPaperTiles }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Tile name="Attempted" value={String(tiles.attempted)} />
      <Tile name="Average score" value={percentText(tiles.score)} />
      <Tile name="Accuracy" value={percentText(tiles.accuracy)} />
      <Tile name="Attempt rate" value={percentText(tiles.attemptRate)} />
      <Tile name="Time spent" value={durationText(tiles.timeSpent)} />
    </div>
  );
}
