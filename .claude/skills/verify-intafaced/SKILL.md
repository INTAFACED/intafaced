---
name: verify-intafaced
description: Drive INTAFACED's Customer web app on this checkout's own local test stack the way a person does, and keep the proof. Use it only to see a visible change work, in one of the box's two shared slots, instead of restarting the stack by hand or writing a one-off Playwright probe.
---

# Verify INTAFACED in the running app

A local pass never counts as proof: the proof is the Real-app journeys run CI makes on the pull request's exact head. Dispatch no journey run yourself.

Run each from the checkout's root; `tooling/scripts/verify-app.mjs` says what each does and prints the fix when it refuses:

```sh
pnpm local:stack verify map                        # then read .claude/skills/verify-intafaced/features/README.md and features/<J-id>.md
pnpm local:stack verify launch [<J-id>]            # ready when its last line says `ready`; exit 3: no slot, so CI proves it
pnpm local:stack verify drive <J-id> '#1' ['#2']   # a step's own test; quote '#n', or a bare `#1` runs every step
pnpm local:stack verify look <path> [--sign-up] [--selector <css>]   # one page no step test covers
pnpm local:stack verify doctor                     # when anything looks off
pnpm local:stack verify stop                       # always, after a failed try too
```

Before you trust what you saw:

- The TEST miner door listens on 3999 in every slot: drive a mining-pool step only when the doctor says `other slots up: none`.
- A slot's database keeps every earlier run's data; a file marked `// Stack: fresh` needs a new `LOCAL_STACK_STATE` (`docs/LOCAL-TEST-STACK.md`) on every command from launch to stop.
- In the run folder (`.verify/runs/`), read `summary.md`'s "What the harness said" before trusting a step that reads the shared book or a market. Screenshots show the visible part only, and `-1` is not always the step's own page; the test's assertions at the `file:line` it names are what the step proves.
- Report a step that can't run with the command and the missing precondition, never as proven through another step.
