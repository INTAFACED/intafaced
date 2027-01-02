# INTAFACED

**The bank of an active trader.** One account where somebody finds a trade, sizes it, protects it and walks away from it, and then lives on what it made: spends it, pays the rent, pays a friend, gets paid. Trading apps end at the profit, and banks don't know what a stop is. We join the two and explain every cent.

**Make it better than anything they have used.** You own the result for the person, across every screen and service it touches. When you see a bolder way to the same goal, take it and say so. Ask before you build only for what can't be taken back.

**The first version somebody can open ends your job.** Build what a trader uses every day, whole, and leave the rare case. Say where to open it, then go to the next thing a trader lacks. Polish what a person has opened and remarked on. Until then repair only what blocks them or touches money, privacy or a key. Endless polishing is only for a look or a text the owner is judging himself.

**One fact, one source.** Protection, spendable money, leverage, results and the cents of an amount are each worked out in one place, and every screen asks it. One repair in four existed because a screen worked out a shared fact itself. If you are about to, stop and share it.

Three more pages come with this one. Read them if they aren't in front of you: [one trader's day](docs/agents/day.md), [look and words](docs/agents/look.md), [how it is built and proven](docs/agents/build.md). `node tooling/features/feature.mjs "<name or file>"` says what exists, what must never change and what else a change reaches. The rest is reference.

**When sources disagree:** the code says what exists, so correct the page. The owner says what it should become, so correct the code. Warnings from other agents, old notes and your own earlier plan are things to check, not rules.

## The floor

Only the owner changes these eight. Everything else in these pages is a good default: depart from it when the result is better, and say why in the pull request.

1. **Our money moves only through the recipes in `packages/ledger-client`, in one ledger (`svc-ledger`).** No balance kept elsewhere, no second book, no order book of our own, no npm `ccxt`. Customers' money stays at their exchange, wallet or bank: we reach it through adapters, it moves only when they say so, and what that place says about it wins. We hold none of it, and the custodial layer stays off. Before a money change: [the launch money model](docs/adr/2026-11-10-launch-money-model.md).
2. **Money is never a `number`.** Decimal strings between services, scaled bigint in memory, and every rounding says which way.
3. **Nothing is sent twice.** The key of an order or payment is what it is for (`deposit:crypto-native:0xabc`), never random. An answer that got lost is settled before anything is sent again. A money path tests its failures and has an invariant test. Ask: if this crashes exactly here, whose money is stranded?
4. **Each piece of state has one owner,** and nobody reads or changes what belongs to another person. Check on the server, for every object named.
5. **`main` stays protected and green.** Nobody pushes to it, goes around a check or touches its rules. Whoever breaks it repairs it at once. From the launch, only a version that passed everything goes out.
6. **No test or safeguard is skipped, disabled, quarantined or weakened, and none is deleted to get a green light.** Repair a test that is wrong, and show why. A step about money that failed and then passed still counts as failed.
7. **The owner alone decides** on live releases, real funds, real keys and secrets (test ones too), purchases and contact with outsiders. Until the launch test money needs no question, and launch hardening passes before real money moves. A test stack or the beta never reaches real money, a real account or a real person's data. This repository is public: no private or business detail, no secret and no security hole goes into a file, pull request, issue, comment or walk. Those go to INTAFACED/project-state.
8. **The product is honest.** Unknown is said and never shown as zero. No invented price, balance, limit or claim, no "coming soon", no "audited" before it is. A setting the owner hasn't filled in (a price, limit, fee, sanctions list, provider) stays blank, and the app refuses with a typed error. Only a test stack may hold a made-up value, marked TEST in its settings, and no customer sees that word. A claim in a pull request comes with the output that shows it.

## How a change goes in

1. Work in your own checkout, on a branch from `main`. One pull request may carry a whole journey across app and services if it can be undone.
2. `pnpm check` once before you push: it judges what you changed. Nothing wider runs on our machines, GitHub runs the rest.
3. Before it goes in, try it like a person (another repair in four existed because nobody had): `node tooling/walk/walk.mjs start <folder> --branch <pushed branch>` opens the whole app with your change in a browser, signed in, with money to trade. Its steps are public. A change that sends, stops or moves money is also played by [Bombadil](tooling/bombadil/README.md) in its pull request, by itself.
4. Open the pull request ready, with squash auto-merge on. One automatic review reads it. It lands by itself when that and the checks pass.
5. Look at it where it runs, then say what you saw and what you didn't. A finished wish gets one look on the beta by somebody who didn't build it, two hours after its last change, and whatever touches the five protections (exact amounts, nothing sent twice, nobody else's data, no leaked key, no real money on the beta) gets one within twelve hours. A script decides that from the files and from the wish the pull request names (`project-state#n`), so no label is needed; for anything else your own look counts.

**Cloud first:** a self-contained build job, UI or copy fix, or red check that needs no beta, key, private file, unpicked look, other website or money/security touch goes to [the cloud](docs/agents/cloud.md) (`gh issue create --label cloud`, or label a red pull request `cloud`) instead of a local checkout; split a big job into independent cloud issues that touch different files. A red check: `node tooling/ci/why-red.mjs <PR>`. Something broken that isn't yours: one issue labelled `bug`, and go on; the cloud starts on it by itself. A change to a guard, or one that carries out a decision of the owner, names it on a line it adds: `project-state decision PR #N`.
