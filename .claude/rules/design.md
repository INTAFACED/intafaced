---
paths:
  - 'apps/**'
  - 'packages/ui/**'
---

# The look is open

The owner is choosing a new look for the customer app (project-state decision PR #5070). Until he has chosen, nothing in this repository says how a new screen should look: not the colours, sizes, spacing and tests of today's screens, and no older note, picture or decision.

- **Leave today's screens alone.** The new front replaces them, so nobody restyles them or repairs what only they get wrong (project-state decision PR #5526). Money, orders, sign-in and the data behind them are still repaired, with the parts a screen already has.
- **Don't start a new screen from an older look.** What the owner picked and rejected is in the private project-state: `gh api repos/INTAFACED/project-state/contents/design/new-look/README.md -H 'Accept: application/vnd.github.raw'`. His newest words on project-state#5356 win where they differ.
- **Build it in `apps/customer/src/next/`,** not in `features/`. [Its page](../../apps/customer/src/next/AGENTS.md) says what a screen may import and how it reaches the beta.
- **Design and everything visual runs on extra high, never below high,** helpers too (project-state decision PR #5479).
- **It has to be right on the owner's two screens** when he opens it, not in pictures before every push. At full size they are 1710 × 1107 at double sharpness, about 980 high inside the browser, and 5120 × 1440 at single sharpness.
- **See it run:** the preview link opens a pushed branch on the beta in about a minute ([beta-link.md](../../docs/runbooks/beta-link.md)). Only a change to a service needs more: `LOCAL_STACK_NEXT_FRONT=everyone pnpm local:stack verify launch` starts a test stack with the new front; without that setting you get today's. `pnpm local:stack verify look <path>` then takes a picture. CI's pictures, one for each step that opened a page, are in the Real-app journeys run's artifacts (`real-app-journeys-pictures-<n>`).
- **Three products, each with a design system of its own:** the desk, the rest of the desktop, and the phone. He chooses each one separately.
- **Fixed for good:** the logo and the wordmark, the three metal wallet cards, dark only, and no "TEST" label.

What holds in any look:

- **Text can be read:** enough contrast, and it still fits when it is long, enlarged or written from right to left (use start and end, never left and right).
- **Everything works from the keyboard,** and you can see where the focus is.
- **States are honest.** Loading, unknown and failed each say so, and are never shown as zero. Refusals come from the one catalogue; on today's screens the slots in `packages/ui/src/lit/templates/` draw them.
- **Amounts are exact,** and never cut off without saying so.
