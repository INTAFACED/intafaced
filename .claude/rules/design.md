# The customer app's look

- **The trading desk's look is locked** (project-state decision PR #OWNER-WORDS-PENDING(number)). Its values live in `packages/ui/src/tokens/products/desk-values.ts`, and `desk.md` beside it is the page made from them. Only a new decision of the owner's changes one.
- **The desktop app and the phone are not locked.** Each gets its own design system when the owner locks that product. What he decided, rejected and left open is in `design/new-look/README.md` in the private project-state. The redesign's lead chat builds the new looks; everyone else fixes faults with the parts already here.
- **Every colour, size, radius and shadow comes from the design system of the product you are in,** by its role names. Use logical sides (start and end), never left and right. `tooling/ci/look-drift.mjs` names each line that breaks this. A raw value that must stay, such as another company's exact brand colour, ends its line with `look-drift-allow: <reason>`.
- **A room never draws its own refusal or warning.** Today they come from the slots in `packages/ui/src/lit/templates/`. The slots for legal text and risk warnings wait for launch prep. The beta is dark only.
