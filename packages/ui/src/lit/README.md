# The lit kit (`@intafaced/ui/lit`)

The customer app's only look: Lime A, the owner's palette (direction: project-state `design/new-look/README.md`). A room reads only `--lit-*` roles, never `--if-*` or `--color-*`; the beta is dark only.
`contracts.ts` (frozen names), `tokens.ts`, `lit.css`, `generate.ts` and `components/` are lane B1; `templates/` is B2; `../a11y/` is B4. A new role, slot or component name goes through `contracts.ts` (ask B1).

- No copy in the kit: every word arrives as a prop from the i18n catalogue or the legal text registry. Money arrives as decimal strings, formatted by `packages/i18n`.
- Light-dependent roles (rims, corner glow) are colours; the component draws the gradient, because a custom property resolves where declared. Image roles (`field`, `glass-bg`, `primary-bg`, `secondary-bg`) only with the `background` shorthand.
- Glass only on nav and sheet layers; content panels are solid and money sits on them. One primary button per view. No 3D on a confirm or review step.
- Risk band and legal slots render only with `LegalSlotsSwitch` on (`templates/frame.tsx`), off until launch prep; on, `legal` renders first, from the registry, never faded, brand-coloured or smaller than body text.
- `data-dir` colours apply at zero specificity: leave colour on direction values to the templates. Every chart reconciles to its total or shows "other"; illustrative figures say TEST.
- Components read only `--lit-*` roles (no raw colour or shadow) and logical sides only; density-scaling spacing reads density roles (`gap-item`, `pad-panel`, `control-h`), structural px only in the kit's own sheet.
- Changing a value: edit `tokens.ts`, run `pnpm exec tsx src/lit/generate.ts` in `packages/ui`, commit both.
