# A feature's record

Reference. `pnpm feature` says what it can do; `node tooling/features/feature.mjs …` is the same without packages:

```sh
pnpm feature "trailing stop"     # what it is for, what must never change, where it is on the desktop and the phone, its code now, what it reaches
pnpm feature live/account.ts     # the features a file belongs to, what they must never lose, and what Bombadil plays and tests of it
pnpm feature --state protection  # every place that has to agree about it, and who reads or changes it
pnpm feature --new panel         # every file a new panel, room, action, alert or key touches, and with `money` whatever moves money
```

"No record" doesn't mean "not built": then it lists the files that hold the words. The tests it names exist; whether they ran on your commit only their run says.

**A record** is `<name>.feature.ts` beside the code where the feature starts. For a service, a crate or a package it lies in that one's own folder, outside `src` and without the type import, because no service may import the app. Copy [the trailing stop's](../../apps/customer/src/next/live/orders/trailing-stop.feature.ts). [feature.ts](../../apps/customer/src/next/feature.ts) explains the fields, [feature-map.ts](../../apps/customer/src/next/feature-map.ts) holds the shared states.

- `never` is for the owner's words and for money, privacy and safety: whose money, which order, what must be said. How it works today goes in `note`, so that nobody takes it for a rule.
- `(Bombadil tries to break this each night)` behind a `never` line: a rule of [the robot](../../tooling/bombadil/README.md) judges the whole sentence. The pair stands with the rule, under `keeps` in [tested.mjs](../../tooling/bombadil/tested.mjs), and the gate fails when you reword the line: read the rule again before you copy the new words there.
- `for`, `never` and `note` have 80 words together. Write only what the code can't say.
- `called` holds the words somebody would ask with. Two features may share one; a name belongs to one alone. A question finds a record by these and its name. The sentences only back that up.
- `marks` are exact names that belong to this feature alone (`trailing_stop`, not `stop`). Name a state in `reads` or `changes` only when a wrong value of it would make this feature wrong.
- The app's own rules for words hold here too: no key written by hand, no model provider's name, no word that calls the app a trial.

The gate fails when a panel, desk, room, key, action or service has no record, or a record names something that is gone. It can't see a behaviour that changes while every name stays: correct the record of what you change.

**The manual.** People read one page per feature in the app, from `apps/customer/src/next/manual/pages/`. `pnpm feature` names the page a feature stands on: correct what your change makes untrue, in the same pull request. [kinds.ts](../../apps/customer/src/next/manual/kinds.ts) says how one is written.

**A plan or a pull request missed a place?** Put that place into the record, or into `feature-map.ts` when several share it.
