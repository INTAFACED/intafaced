# The customer app's look

- **Use only the design kit.** Every colour, size, radius and shadow in `apps/customer` and `packages/ui/src/lit` comes from the kit's role tokens. Use logical sides (start and end), never left and right. `tooling/ci/look-drift.mjs` names each line that breaks this. A raw value that must stay, such as another company's exact brand colour, ends its line with `look-drift-allow: <reason>`.
- **There is one look** (`data-look="lit"`), and its page is `/kit`. The beta is dark only. The owner's direction and references are in `design/new-look/README.md` in the private project-state.
- **A room uses the design's markup as it is.** Its warnings and states come from the slots in `packages/ui/src/lit/templates/`. A room never draws its own refusal or TEST label. The slots for legal text and risk warnings wait for launch prep.
