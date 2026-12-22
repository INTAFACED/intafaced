# INTAFACED verification map

This folder is the maintained source for verifying what a person can do in INTAFACED. Each feature is one journey in `docs/roadmap/journeys.json`. Its steps are the journey tests titled `<J-id> #<n>` in `apps/customer/tests/real-app/`. Run `pnpm local:stack verify map` first: it writes `index.md` and one `<J-id>.md` per journey here, from those two sources. This README is the only file here written by hand. A step's words change in the journey list and its test, never in a generated file.

## Baseline preconditions

- `pnpm local:stack verify launch` ended `ready`, and `pnpm local:stack verify doctor` ends `worth driving`.
- The stack is this checkout's own, in its own slot: Customer at `http://127.0.0.1:3210` plus 1000 × slot. The doctor prints it.
- The stack was readied by `launch`: the TEST gates applied, the TEST market maker quoting, and the TEST content seeded (earn pools, loan products, house inventory, the TEST P2P method).
- A journey that reads past trades was launched with its id (`launch <J-id>`), so the TEST chart history step ran (a market that already had trades keeps its own).
- A journey on the TEST chain needs a stack with one (an anvil binary installed); without it, its chain steps fail and the reason is that precondition.
- Never drive an instance this run did not start.

## Driving conventions

- Drive a step through its own test: `pnpm local:stack verify drive <J-id> '#<n>'`. A step test may act as the TEST person an earlier test in its file made (a serial file, or `journeyState`): the drive then runs that file's tests up to the step, and says so. The feature file's Gotchas name such files.
- A slot's database keeps earlier runs' data (a stop keeps it). Never read a count or a list as fresh unless the file says `// Stack: fresh` and the state folder is new.
- Each file's `// World:` line names what it changes in the shared stack (orders on the book, service restarts, gates, the posting freeze, the stack's tools). The harness puts the world back between files.
- For a page no step test covers yet, use `pnpm local:stack verify look <path> [--sign-up] [--selector <css>]`.
- The tests act through roles, accessible names, labels and `data-testid` or `data-*` handles, never through coordinates or tab order.
- Treat every command as literal. Quote `'#<n>'`: an unquoted `#` starts a shell comment.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen. The step test asserts both, and the run's `summary.md` names each test.
- UI proof is the run folder: `summary.md`, the screenshot of each page as its test ended, and for `look` the page's ARIA snapshot.
- Side effects are proven by the step tests' reads through the services' own doors (the ledger, an order, a notice), not by the screen alone.
- Record the feature id and the step with every artifact: the run folder's name and `summary.md` carry both.
- Report a step that cannot run with the command you ran and the precondition that was missing. If the seed lacks it, say so; never weaken the test to pass.
- Never report a step as verified through a different step, or a part-of-a-step test as the step.
- A local pass is never the proof: a step counts when it passes in the Real-app journeys run on `main`.

## Feature entry contract

Each generated feature file starts with an H1 title (`<J-id>: <journey title>`) and one paragraph: where in the app it is, and which test files drive it. It then has exactly four H2 sections, in this order.

1. `Sub-features` lists each step as `#<n>` with the words of the test that proves it, and what it waits on, when someone outside has to act first. Its last line names the UI states (hover, focus, disabled, loading, empty, error or refusal, selected, open or expanded) its tests' titles or Playwright calls name, each with its `file:line`, and marks the rest not named: a drive does not show those, so check one by hand with `look`.
2. `How to get to it (user POV)` lists the paths a person opens, as the journey's tests open them, each with the keys its room's screen binds (from the screen's own code, by `file:line`), or why they were not read, then the keys the top bar binds on every page.
3. `Driving it with verify` starts with `Preconditions:`, each test file with what it changes in the shared stack and who it acts as (a TEST person, a second trader, staff, an operator), then pairs each step with its exact drive command, the test whose pass is the observable result, and what that step needs beyond the baseline (the TEST chain, past trades, a fresh stack, the live TEST market).
4. `Gotchas` lists what can waste or invalidate a run: serial files, past-trade reads, a fresh-stack need, a live market, tests that prove no step, steps no test proves yet, steps that wait on someone outside, and the TEST stand-in each opened door meets on this stack (from `docs/LOCAL-TEST-STACK.md`, "Every Customer door is reachable").

## Features

`index.md`, generated, lists every journey by module with how many of its steps a drive can prove now. Start from the journey your change touches. `docs/roadmap/journeys.json` holds the journey list. `index.md` is its readable view, never a second copy kept by hand.
