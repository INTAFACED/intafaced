# One short record for each feature

Before you plan or change something a person can do, ask for it:

```sh
pnpm feature "trailing stop"     # what it is for, what must never change, where it is on the desktop and the phone, its code now, what it reaches
pnpm feature live/account.ts     # before you change a file: the features it belongs to, and what they must never lose
pnpm feature                     # every feature, one line each
pnpm feature --state protection  # every place that has to agree about it, and who reads or changes it
pnpm feature --new panel         # every file a new panel, room, action, alert or key touches, and with `money` whatever moves money
pnpm feature --guide             # the panels and keys in a person's words, for the guide
```

It needs no packages: `node tooling/features/feature.mjs …` does the same. Its answer is worked out from the code each time and never committed. "No record" doesn't mean "not built": then it lists the files that hold the words.

**Wanted, built and proven are three answers.** What the owner wants stands in project-state. What is built is what the command finds in the code. The tests it names exist; whether they ran on your commit only their run says.

## Writing one

A record is `<name>.feature.ts` beside the code where the feature starts; for a service, a crate or a package it lies in that one's own folder, outside `src`, so no build takes it along, and without the type import, because no service may import the app. Copy [the trailing stop's](../../apps/customer/src/next/live/orders/trailing-stop.feature.ts). The fields are explained in [feature.ts](../../apps/customer/src/next/feature.ts), and the shared states and lists stand in [feature-map.ts](../../apps/customer/src/next/feature-map.ts).

- **A finished feature brings its record in the same pull request.** A new panel or key of something that has one goes into that one.
- `called` holds the words somebody would ask with. Two features may share one: the command shows both. A name belongs to one alone.
- `for`, `never` and `note` have 80 words together. Write only what the code can't say. Which files hold it and what isn't built yet, the command finds itself.
- `never` is what a change would break without a type or a test noticing: whose money, which order, what must be said.
- The app's own rules for words and imports hold in a record too: no key written by hand, no model provider's name, no word that calls the app a trial.
- `on` names the one file to open for the desktop and the one for the phone, or says `'not on the desktop'`, `'not on the phone'`. A file that both draw stands at both. What works behind other screens names the screen where a person notices it.
- `marks` are exact names that belong to this feature alone (`trailing_stop`, not `stop`).
- `changes` and `reads` make the neighbours. Name a state only when a wrong value of it would make this feature wrong.
- A new place that works out a shared state goes into `feature-map.ts` in the same pull request.

The gate (`pnpm check` and CI) fails for a panel, desk, room, key, action or service without a record, and for a record that doesn't say where it lives, or names a file, function, mark or test that is gone. Its message says what to write.

**A plan or a pull request missed a place?** Put that place into the record, or into `feature-map.ts` when several features share it. No page about it.

**The manual.** A page for people lies in `apps/customer/src/next/manual/pages/` and names the features it is `about`. `pnpm feature` prints it for each of them: read it after your change and correct what is no longer true, in the same pull request. A new feature gets a few lines on the page where somebody would look, or a page of its own. How one is written stands in [kinds.ts](../../apps/customer/src/next/manual/kinds.ts).

**What it can't see:** a behaviour that changes while every name stays the same. Read the record of what you change, and correct it; the reviewer asks for that.
