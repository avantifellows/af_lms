---
name: add-component
description: Add a React component with its colocated Vitest + Testing Library test. Use when building any UI under src/components or a page's client component.
triggers:
  - "add component"
  - "new component"
  - "react component"
  - "client component"
  - "add ui"
edges:
  - target: context/conventions.md
    condition: for naming, structure, and the verify checklist
  - target: context/stack.md
    condition: for the testing stack (Vitest + RTL) specifics
  - target: context/permissions.md
    condition: when the component imports shared constants (use @/lib/constants, not @/lib/permissions)
last_updated: 2026-12-15
---

# Add a React Component

## Context
Components live in `src/components/` (feature subfolders: `visits/`, `curriculum/`,
`performance/`, `quiz-sessions/`, `enrollment/`, `documents/`, `ui/`). PascalCase files,
colocated `*.test.tsx`. Reusable primitives are in `src/components/ui/` and visit form
inputs (`RadioPair`, `RemarkField`, `FormLabel`). Test stack: Vitest + `@testing-library/react`
+ jsdom (`vitest.config.ts`, `src/test-setup.ts`).

## Steps
1. Create `src/components/<area>/<Name>.tsx`. Add `"use client"` only if it uses state/effects/events.
2. Reuse `ui/` primitives and theme tokens (Tailwind v4) — don't hand-roll buttons/cards or hardcode colors.
3. Client mutations call internal API routes via `fetch` (never `query()` or `@/lib/db`).
4. For shared constants (e.g. `PROGRAM_IDS`) import from `@/lib/constants` — NOT `@/lib/permissions` (server-only).
5. Create colocated `<Name>.test.tsx`: render with RTL, use `@testing-library/user-event`, assert behavior. Mock modules with `vi.mock`; stub network with `vi.stubGlobal("fetch", ...)`.
6. Run `npm run test:unit:watch` while iterating; `npm run lint` before done.

## Gotchas
- **Never import `@/lib/db`** (or anything transitively pulling the pool) into a client component — it breaks the build/leaks server code.
- **Constructor/`new`-able mocks** need `vi.fn(function(){ return {...} })`, not arrow functions.
- **Variables used inside a `vi.mock()` factory** must be wrapped in `vi.hoisted()` (the factory is hoisted above `const`s).
- **Fake timers + async rendering**: call `vi.useFakeTimers()` AFTER `await ServerComponent(props)` + `render(jsx)`; use `fireEvent` not `userEvent`, wrap advances in `act(async () => await vi.advanceTimersByTimeAsync(n))`; don't pair `waitFor` with fake timers.
- **Fake timers + a client component that fetches on mount** (e.g. a polling tab): call `vi.useFakeTimers()` *before* `render`, so timers set after the first load are fake too; then don't use `findBy*` (it waits on the faked `setTimeout` and hangs). Instead flush with a small helper that loops `await act(async () => { await vi.advanceTimersByTimeAsync(0); })` a few times, and assert with `getBy*`. See `TestAttendanceTab.test.tsx` "refresh".
- **Shared `ui/Modal`**: it already renders `role="dialog"` + `aria-modal="true"` on its root (callers pass `aria-labelledby` etc. straight to `<Modal>` — never nest another `role="dialog"` inside it), moves focus to the first focusable element (or the dialog itself) on open, traps Tab/Shift+Tab while it is the topmost open Modal, and restores focus to the opener on close. Restoring focus scrolls the page to the opener; pass `keepScrollOnClose` when what the modal changed should stay in view (Edit Student under JNV NVS, #667).
- **Escape inside a `ui/Modal`** (a dropdown that should close on its own, #660): `event.stopPropagation()` is not enough in the app. Next hydrates `document`, so React's listener and the Modal's are on the same node; use `event.nativeEvent.stopImmediatePropagation()`. RTL renders into a `div`, so a unit test passes either way: check it in Playwright. See `G10BoardCombobox`.
- **`ui/SearchableMultiSelect`** (#476): a button-opened, searchable checkbox list for multi-value filters — props `{ label, options: {value, label}[], selected, allLabel, pluralNoun, onChange }`. The button reads `allLabel`, the one selected label, or "n `pluralNoun`"; no chips. Selected options are listed first, in an order fixed when the list opens (so a ticked option doesn't jump). It wraps everything in `role="group"` named by `label`, so tests find it with `getByRole("group", { name })`, open it via its button, and tick native checkboxes. It is controlled: the caller owns `selected` and any URL writing. First used by the Visit Summary filter bar.
- **`ui/SegmentedControl`**: an option `label` may be a node (the Test Attendance period strip's "live" pill); `hideLabel` keeps the group label for screen readers only (`aria-label` still names the group). Re-clicking the selected option does not call `onChange`.
- **Phone card layout (style guide §15)**: render the cards in a `sm:hidden` list and the table in a `hidden sm:block` wrapper, as `src/app/visits/page.tsx` does. jsdom applies no CSS, so both are in the DOM in tests: scope queries to one (`within(getByRole("table", { name }))`, or `getByRole("list", { name })` for the cards), or `getByText` finds two. Playwright skips the hidden one. See `src/components/test-attendance/MonthPage.test.tsx`.
- **GPS state machines** (visit forms): mock `@/lib/geolocation` (`getAccurateLocation`/`getAccuracyStatus`); hold the fetch promise open to observe intermediate states (see `src/components/visits/AGENTS.md`).

## Verify
- [ ] PascalCase filename; colocated `*.test.tsx` exists and passes.
- [ ] No server-only import (`@/lib/db`) reachable from the client component.
- [ ] Reuses `ui/` primitives + theme tokens; no hardcoded colors.
- [ ] Network goes through `fetch` to internal API routes.
- [ ] `npm test` + `npm run lint` clean.

## Debug
- "Cannot use import statement"/pool errors in a test → a server-only module leaked in; mock or move it.
- Test hangs → fake-timer ordering (see gotcha); ensure timers start after async render.
- Act warnings → wrap state-changing interactions in `act`/`await` or use `user-event`.

## Update Scaffold
- [ ] If a new reusable primitive or test idiom emerged, note it in `context/conventions.md` or here.
