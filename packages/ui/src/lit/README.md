# The lit kit (`@intafaced/ui/lit`)

The parts today's screens are drawn with. It is no look to keep: each product gets its own design system (`.claude/rules/design.md`). Fix faults here, and build nothing new on it. A room reads `--lit-*` roles, never `--if-*` or `--color-*`. Names are declared in `contracts.ts`.

- No copy in the kit: every word arrives as a prop from the i18n catalogue or the legal text registry. Money arrives as decimal strings, formatted by `packages/i18n`.
- Light-dependent roles (rims, corner glow) are colours; the component draws the gradient, because a custom property resolves where declared. Image roles (`field`, `glass-bg`, `primary-bg`, `secondary-bg`) only with the `background` shorthand.
- Risk band and legal slots render only with `LegalSlotsSwitch` on (`templates/frame.tsx`), off until launch prep; on, `legal` renders first, from the registry, never faded, brand-coloured or smaller than body text.
- `data-dir` colours apply at zero specificity: leave colour on direction values to the templates. Every chart reconciles to its total or shows "other".
- Components read only `--lit-*` roles (no raw colour or shadow) and logical sides only; density-scaling spacing reads density roles (`gap-item`, `pad-panel`, `control-h`), structural px only in the kit's own sheet.
- Changing a value: edit `tokens.ts`, run `pnpm exec tsx src/lit/generate.ts` in `packages/ui`, commit both.
