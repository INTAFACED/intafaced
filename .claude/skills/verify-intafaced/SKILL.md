---
name: verify-intafaced
description: Drive INTAFACED's customer app on this checkout's own test stack, the way a person does, and keep pictures of what happened. Use it when the preview link can't show your change, because a service changed too, instead of starting the stack by hand or writing a one-off browser script.
---

# See your change work in the running app

What you see here helps you, but it is never proof. A step counts when it passes in the Real-app journeys run on `main`.

Run these from the top of the checkout. Each one says what it does, and prints the fix when it refuses:

```sh
pnpm local:stack verify map                        # writes a page per journey in .claude/skills/verify-intafaced/features/
pnpm local:stack verify launch [<J-id>]            # ready when the last line says `ready`; if it refuses, it prints the command that runs the walks on GitHub
pnpm local:stack verify drive <J-id> '#1' ['#2']   # runs a step's own test; quote '#1', or every step runs
pnpm local:stack verify look <path> [--sign-up] [--selector <css>]   # opens one page that no step covers
pnpm local:stack verify doctor                     # when something looks wrong
pnpm local:stack verify stop                       # always at the end, after a failed try too
```

A drive starts from this baseline:

- **`launch` ended `ready`, and `doctor` ends `worth driving`.** Drive only a stack you started. An agent starts none on a Mac, and none for a change that touches only screens: the refusal prints the command that runs its walks on GitHub.
- **`launch` switched on the TEST gates and filled in the TEST content:** the TEST P2P method.
- **A journey on the TEST chain** needs an installed `anvil`.

Before you trust what you saw:

- **The database keeps what earlier runs wrote.** A test file marked `// Stack: fresh` needs a new `LOCAL_STACK_STATE` on every command from launch to stop (`docs/LOCAL-TEST-STACK.md`).
- **Read `summary.md` in the run's folder** (`.verify/runs/`), above all "What the harness said", before you trust a step that reads a market. A picture shows only the visible part of a page. What a step proves is its test's assertions.
- **If a step can't run,** say which command failed and what was missing. Never count it as proven by another step.
