"use client";

import Link from "next/link";
import { useState } from "react";
import { Search } from "lucide-react";
import { Card } from "@/components/ui";
import type { AlumniSchool } from "@/lib/alumni/schools";

// The Alumni home's school cards, with a search by school name or code (every
// typed word, any order), so a school is quick to find among hundreds. Without
// a search only the first few cards are drawn (most to add first), until "Show all".

const FIRST_CARDS = 48;

const matches = (school: AlumniSchool, q: string) => {
  const text = `${school.name} ${school.code}`.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
};

export default function SchoolList({ schools }: { schools: AlumniSchool[] }) {
  const [q, setQ] = useState("");
  const [showAll, setShowAll] = useState(false);
  const matching = schools.filter((s) => matches(s, q));
  const shown = q.trim() || showAll ? matching : matching.slice(0, FIRST_CARDS);
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-text-primary">Schools</h2>
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search schools by name or code"
            aria-label="Search schools"
            autoComplete="off"
            className="w-full rounded-md border border-border bg-bg-card py-2 pl-9 pr-3 text-sm text-text-primary focus:border-accent focus:outline-none"
          />
        </div>
      </div>
      {q.trim() && (
        <p className="mb-3 text-sm text-text-muted" aria-live="polite">
          {matching.length} of {schools.length} schools match
        </p>
      )}
      {shown.length ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((s) => (
            <li key={s.code}>
              <Card elevation="sm" className="h-full p-5 transition-shadow hover:shadow-md">
                <Link href={`/alumni/${encodeURIComponent(s.code)}`} className="block">
                  <h3 className="font-semibold text-text-primary">{s.name}</h3>
                  <p className="mt-0.5 font-mono text-xs text-text-muted">{s.code}</p>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium">
                    <span className={`rounded-full px-2 py-0.5 ${s.toAdd ? "bg-brand-coral-bg text-brand-coral" : "bg-bg-card-alt text-text-muted"}`}>
                      {s.toAdd} to add
                    </span>
                    <span className="rounded-full bg-brand-gold-bg px-2 py-0.5 text-text-primary">{s.alumni} alumni</span>
                  </div>
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg bg-bg-card-alt p-4 text-sm text-text-muted">No school matches “{q.trim()}”.</p>
      )}
      {shown.length < matching.length && (
        <button type="button" onClick={() => setShowAll(true)} className="mt-4 text-sm font-semibold text-accent hover:underline">
          Show all {matching.length} schools →
        </button>
      )}
    </section>
  );
}
