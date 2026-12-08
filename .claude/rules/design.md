# Customer app look: the design system only

- A customer room (`apps/customer`) and the kit (`packages/ui/src/lit`) take every colour, size, radius and shadow from the kit's role tokens, and use logical sides only (block sides too in the new look); `tooling/ci/look-drift.mjs` names each raw value or physical side it refuses. A raw value that must stay (a third party's exact mark colour) ends its line with `look-drift-allow: <reason>`.
- The owner's look direction and references: project-state `design/new-look/README.md`. The kit is the only look (`data-look="lit"`, kit page `/kit`); the beta is dark only, light waits behind `?scheme=light` until after the beta.
- A room takes the redesign's markup as it is; its warnings and state come from the slots in `packages/ui/src/lit/templates/`, never its own refusal or TEST label. Legal slots and risk bands wait for launch prep (owner decision 2026-10-27).
