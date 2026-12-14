"use client";

import Link from "next/link";
import { useState } from "react";

import { Input } from "@/components/ui";

type Place = { kind: "school" | "centre"; id: number; name: string };

export default function PlacePicker({ places }: { places: Place[] }) {
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const shown = places.filter((p) => !q || p.name.toLowerCase().includes(q));
  return (
    <div className="space-y-2">
      <Input placeholder="Search Schools and centres" value={search} onChange={(e) => setSearch(e.target.value)} />
      <ul className="divide-y divide-border rounded-lg border border-border bg-bg-card">
        {shown.slice(0, 200).map((p) => (
          <li key={`${p.kind}-${p.id}`}>
            <Link href={`/photos/${p.kind}/${p.id}`} className="block px-3 py-2 text-sm hover:bg-hover-bg">
              {p.name} <span className="text-text-muted">{p.kind === "centre" ? "Centre" : "School"}</span>
            </Link>
          </li>
        ))}
        {shown.length === 0 && <li className="px-3 py-2 text-sm text-text-muted">No matches</li>}
      </ul>
    </div>
  );
}
