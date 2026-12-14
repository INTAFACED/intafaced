# Effects in product code: the recipe

Every finding of `garden/no-effect-in-product` goes, one site at a time, by this page. Read it whole before you touch a
file. You do not edit this page, the classifier or the rule; a case they get wrong goes back to whoever gave you the
files, with the site and why.

The desk (`DESK` in `classify.mjs`: `features/trade/screen`, `features/charts/screen`, `features/notifications/screen`, `features/trade`,
`features/watchlists`) is counted apart (`--desk`); its effects move by this page like every other.

## 1. Sort the site

Run `node tooling/lint/effects/classify.mjs <your files>`. It prints each effect with a first reading of its kind. Read
the effect yourself and decide its kind by what it does, not by the reading: the reading is wrong where the text misleads
it (a `.current` that is only a latest-callback ref, a `load…()` that is a local function).

## 2. Move it by its kind

- **load** (reads a service or the network): `useResource(load, key)` (customer `src/shared/resource.ts`, admin
  `src/lib/hooks/use-resource.ts`), its key built from every input the load reads; `reload()` where the room loaded again.
  A room that keeps its last answer while the next loads reads `useKept(ready)` (`src/shared/kept.ts`). A poll is a
  `useResource` plus `useInterval(reload, ms)`. A load that is a write (it opens, marks read, claims) stays a write: it
  runs where the user's act starts it, or, if it truly must run on arrival, from a hook in the data homes named for it.
- **sync** (keeps something outside React in step): a hook from `src/shared/outside.ts` (customer) or
  `src/lib/hooks/use-outside.ts` (admin): `useInterval`, `useTimeout`, `useWhenSet`, `useEventListener`, `useMediaQuery`,
  `useResizeObserver`, `useMounted`; then the narrow ones beside them (`focus-trap.ts`, `reveal.ts`, `route-watch.ts`,
  `keyboard-focus.ts`, `use-debounced.ts`, `device-stored.ts`). Only when none fits, add one hook to the data homes, named
  for what it keeps in step, with a render test beside it, and use it from every site of that shape in your part.
- **reset** (state set back to a constant when an input changes): give the part that holds the state a `key` of that
  input, so React starts it fresh; where the part also holds state that must survive, adjust during render instead:
  `const [seen, setSeen] = useState(input); if (input !== seen) { setSeen(input); setX(initial); }`.
- **derived** (state copied from props or other state): delete the state and compute the value during render;
  `useMemo` only when the computation is costly. A last value kept across loading is `useKept`.
- **action** (something run because a value changed: a callback, a write, a navigation, a report): call it in the event
  handler or the answer's callback that changed the value. Writing a draft on every change is the change handler's
  job; telling a parent a run finished is the run's own callback's.

The effect, the state it fed and any `eslint-disable` for its dependencies go together. Never wrap an effect in a new
helper only to move the finding: a hook you add in the data homes is named for one outside thing and used by more than
one site, or by one site whose outside thing no existing hook keeps.

## 3. The verification contract

For each part, in the PR:

1. `node tooling/lint/count-rule.mjs garden/no-effect-in-product <your files>` prints `0`, and the count on the whole
   checkout fell by your part's sites.
2. Each touched app's types (`pnpm --filter <app> typecheck`), lint (`pnpm lint <files>`) and the unit and render tests
   beside your files pass.
3. The screen renders the same: CI's Real-app journeys on the PR's head for the rooms the part touches, unchanged.
4. Name in the PR each site whose kind differed from the classifier's reading, and each hook you added.

## 4. The fences

- Edit no journey test (`apps/customer/tests/real-app/`). A changed journey test voids its proof.
- Never weaken, skip or delete a test to get green; a test that read the effect's timing is rewritten to read what the
  user sees, keeping every protection it has.
- **No evasion.** Calling the effect by another name (`React.useEffect` through an alias, `useInsertionEffect`, a
  helper outside the data homes that only forwards to one) is the same finding hidden, and fails the part.
- A money, sign-in or permission path keeps its idempotency keys, refusals and order of calls exactly.
- Edit only the files given to you, plus hooks you add in the data homes and their tests.
