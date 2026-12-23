# The look is open

The owner is choosing a new look for the customer app (project-state decision PR #5070). Until he has chosen, nothing in this repository says how a new screen should look: not the colours, sizes, spacing and tests of today's screens, and no older note, picture or decision.

- **Don't restyle a screen that exists.** Fix its faults with the parts it already has. Its styles and appearance tests describe what ships today, and they leave when a new screen replaces it.
- **Don't start a new screen from an older look.** Its look comes from the owner's newest words on project-state#5356. It is drawn in `apps/customer/src/next/`, where a test keeps the old parts out.
- **Three products, each with a design system of its own:** the desk, the rest of the desktop, and the phone. He chooses each one separately.
- **Fixed for good:** the logo and the wordmark, the three metal wallet cards, dark only, and no "TEST" label.

What holds in any look:

- **Text can be read:** enough contrast, and it still fits when it is long, enlarged or written from right to left (use start and end, never left and right).
- **Everything works from the keyboard,** and you can see where the focus is.
- **States are honest.** Loading, unknown and failed each say so, and are never shown as zero. Refusals come from the one catalogue; on today's screens the slots in `packages/ui/src/lit/templates/` draw them.
- **Amounts are exact,** and never cut off without saying so.
