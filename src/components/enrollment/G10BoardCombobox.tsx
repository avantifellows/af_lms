"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  g10BoardLabel,
  groupG10Boards,
  searchG10Boards,
  type G10Board,
} from "@/lib/g10-boards";

interface G10BoardComboboxProps {
  id: string;
  /** Every board, deactivated ones included: they name a stored code but are not offered. */
  boards: readonly G10Board[];
  /** The chosen board's code, or "" for none. */
  value: string;
  onPick: (code: string) => void;
  /** Called as the user types, before anything is picked. */
  onSearch?: () => void;
  className: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}

/** The open list under the field, or what it says when no board matches. */
function G10BoardList({
  id,
  groups,
  value,
  activeCode,
  optionId,
  onPick,
}: {
  id: string;
  groups: ReturnType<typeof groupG10Boards>;
  value: string;
  activeCode: string | null;
  optionId: (code: string) => string;
  onPick: (code: string) => void;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  const activeOptionId = activeCode === null ? null : optionId(activeCode);

  // The form scrolls, so the list can open below its visible part.
  useEffect(() => {
    popupRef.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  useEffect(() => {
    if (!activeOptionId) return;
    document.getElementById(activeOptionId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeOptionId]);

  return (
    <div
      ref={popupRef}
      // Keeps the focus in the input while the list is tapped or scrolled.
      onMouseDown={(event) => event.preventDefault()}
      className="absolute inset-x-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-border bg-bg-card shadow-lg"
    >
      <div id={id} role="listbox" aria-label="G10 boards">
        {groups.map(({ heading, boards: grouped }, index) => (
          <div key={heading} role="group" aria-labelledby={`${id}-heading-${index}`}>
            <div
              id={`${id}-heading-${index}`}
              role="presentation"
              className="bg-bg-card-alt px-3 py-1.5 text-xs font-semibold text-text-muted"
            >
              {heading}
            </div>
            {grouped.map((board) => (
              <div
                key={board.code}
                id={optionId(board.code)}
                role="option"
                aria-selected={board.code === value}
                onClick={() => onPick(board.code)}
                className={`flex min-h-[44px] cursor-pointer items-center px-3 py-2 text-sm text-text-primary sm:min-h-0 ${
                  board.code === activeCode ? "bg-hover-bg" : "hover:bg-hover-bg"
                } ${board.code === value ? "font-semibold" : ""}`}
              >
                {g10BoardLabel(board)}
              </div>
            ))}
          </div>
        ))}
      </div>
      {groups.length === 0 && (
        <p aria-live="polite" className="px-3 py-3 text-sm text-text-muted">
          No board matches. Check the spelling or try the short form.
        </p>
      )}
    </div>
  );
}

const ARROW_STEPS: Record<string, 1 | -1 | undefined> = { ArrowDown: 1, ArrowUp: -1 };

/** What is typed, which boards it finds, and the one the keyboard is on. */
function useG10BoardSearch(boards: readonly G10Board[], value: string) {
  const [open, setOpen] = useState(false);
  // Null while the field shows the chosen board rather than a search.
  const [search, setSearch] = useState<string | null>(null);
  const [activeCode, setActiveCode] = useState<string | null>(null);

  const active = boards.filter((board) => board.is_active);
  const matching = (text: string) => groupG10Boards(searchG10Boards(active, text));
  const groups = matching(search ?? "");
  const offered = groups.flatMap((group) => group.boards.map(({ code }) => code));

  /** Opens the whole list on the chosen board, or on `otherwise` when it is not offered. */
  const openList = (otherwise: string | null = null) => {
    setSearch(null);
    setOpen(true);
    setActiveCode(active.some(({ code }) => code === value) ? value : otherwise);
  };

  const type = (text: string) => {
    setSearch(text);
    setOpen(true);
    // Enter picks the first match; with nothing typed there is none to pick.
    setActiveCode(text.trim() ? (matching(text)[0]?.boards[0].code ?? null) : null);
  };

  const move = (step: 1 | -1) => {
    if (!open) return openList(offered[0]);
    const from = activeCode === null ? -1 : offered.indexOf(activeCode);
    const to = from === -1 ? 0 : Math.max(0, Math.min(from + step, offered.length - 1));
    setActiveCode(offered[to] ?? null);
  };

  const close = () => {
    setOpen(false);
    setSearch(null);
  };

  return { open, search, groups, activeCode: open ? activeCode : null, openList, type, move, close };
}

/**
 * The G10 Board picker for JNV NVS (#645): type part of a board's name or a
 * short form, then pick it. Typed text is only ever a search. Leaving the
 * field, Escape and the ✕ drop it, and the chosen board stays until another is
 * picked.
 */
export function G10BoardCombobox({
  id,
  boards,
  value,
  onPick,
  onSearch,
  className,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
}: G10BoardComboboxProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const { open, search, groups, activeCode, openList, type, move, close } = useG10BoardSearch(
    boards,
    value,
  );
  const chosen = boards.find((board) => board.code === value);
  const shown = chosen ? g10BoardLabel(chosen) : value;
  const optionId = (code: string) => `${listId}-option-${code.replace(/\s/g, "-")}`;

  const pick = (code: string) => {
    close();
    onPick(code);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const step = ARROW_STEPS[event.key];
    if (step) {
      event.preventDefault();
      move(step);
    } else if (event.key === "Enter" && open) {
      // Never submits the form from an open list.
      event.preventDefault();
      if (activeCode) pick(activeCode);
    }
  };

  return (
    <>
      <div
        className="relative"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !open) return;
          // Closes the list only, not the modal around it. Next hydrates the whole
          // document, so the modal's Escape listener sits on the same node as
          // React's and stopPropagation alone does not reach it.
          event.nativeEvent.stopImmediatePropagation();
          inputRef.current?.focus();
          close();
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) close();
        }}
      >
        <input
          ref={inputRef}
          type="text"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={activeCode ? optionId(activeCode) : undefined}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          autoComplete="off"
          placeholder="Type the board's name or short form, e.g. CBSE or Central Board"
          value={search ?? shown}
          onChange={(event) => {
            type(event.target.value);
            onSearch?.();
          }}
          onKeyDown={handleKeyDown}
          onClick={(event) => {
            if (!open) openList();
            // So that typing replaces the chosen board's name.
            if (search === null) event.currentTarget.select();
          }}
          className={search ? `${className} pr-11` : className}
        />
        {search && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              openList();
              inputRef.current?.focus();
            }}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-text-muted hover:text-text-primary"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {open && (
          <G10BoardList
            id={listId}
            groups={groups}
            value={value}
            activeCode={activeCode}
            optionId={optionId}
            onPick={pick}
          />
        )}
      </div>
      {/* A phone cuts the name off before the State, where many boards differ. */}
      {chosen && (
        <p aria-hidden="true" className="mt-1 text-xs text-text-muted sm:hidden">
          {shown}
        </p>
      )}
    </>
  );
}
