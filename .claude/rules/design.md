# Customer app look

- `apps/customer` and `packages/ui/src/lit` use kit role tokens (colour, size, radius, shadow) and logical sides only (`tooling/ci/look-drift.mjs`). Exceptions (e.g. third-party mark colours) end with `look-drift-allow: <reason>`.
- Look direction: project-state `design/new-look/README.md`. Only look: `data-look="lit"` (`/kit`); beta is dark-only (light behind `?scheme=light`).
- Use redesign markup as-is; warnings/states come from `packages/ui/src/lit/templates/` slots, never custom refusal/TEST labels. Legal slots and risk bands wait for launch prep (2026-10-27).
