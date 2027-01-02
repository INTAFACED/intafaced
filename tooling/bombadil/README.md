# Bombadil: a tester that never gets tired

It uses the whole app by itself on GitHub's free machines, with TEST money, hundreds of presses a minute, in an order nobody would think of. While it does, prices jump, orders fill bit by bit, answers get lost, the line is cut, a trade ends while nobody can hear it, and the same person trades on another device. All the time it compares what the desk says with what the exchange holds. What it finds comes back as the shortest list of presses that shows it. No AI takes part, so a night costs nothing.

```sh
node tooling/bombadil/bombadil.mjs --branch <pushed branch>   # your change, about 9 minutes
node tooling/bombadil/bombadil.mjs --branch <b> --phone       # only the phone. Without it the hunt plays the desk once, the phone twice, and the money rooms and two people at one browser on both
node tooling/bombadil/bombadil.mjs --branch <b> --room /money --mood money   # only the money rooms (with --phone: on the phone): it moves dollars out of trading, into it and to somebody, and holds the review beside what left
node tooling/bombadil/bombadil.mjs --branch <b> --mood "two people"   # one signs out through the app, or their sign-in ends, and another signs in at the same browser
node tooling/bombadil/bombadil.mjs --mood all --phone --minutes 5 --machines 6   # meet something again that the night found near money
node tooling/bombadil/bombadil.mjs plants "a stop"            # is a rule awake? Each planted fault that begins so has to be caught. Without a name all of them
node tooling/bombadil/bombadil.mjs night                      # on the Linux box: what the last night found near money, whole. With a run's number that night, or that pull request's check
```

**Before a change goes in** that sends, stops or moves money in the app, its pull request plays by itself ([before.mjs](before.mjs) reads from the feature records whether yours does, about two in five): some six minutes beside the other checks. It stops you only for what you brought: seen twice or played again, and not on main. Main is asked with the same example: on the same machine it plays the very presses your version broke at, from the same beginning, up to three times ([compare.mjs](compare.mjs)), and then games of its own. Only the same rule, broken in the same words after all of the same presses, counts as the same fault. `NOT COMPARED` means that nobody knows whether main does it too, because the presses never brought it again or main could not be led through them: it stays red. The table stands on the run's page. **Green doesn't mean that it saw nothing.** What came once, or what main does too, stops nobody, but it is told: near money always, and an error nobody caught, as an issue with your pull request's number (`tell.mjs`, the job "What it saw and let through"). A change to Bombadil itself plays too, so that it still can. Play your branch yourself when you want the steps sooner, or changed what the robot should know. It doesn't replace the walk you do yourself: it knows what must always hold, and nothing of what is good. Each night it plays on main ([bombadil-nightly.yml](../../.github/workflows/bombadil-nightly.yml)) and opens one issue for each fault.

**Something is broken. What now?** The first lines of `report.md` say it: for an amount, what the page showed, what the exchange or the chain held, the difference and for how long. What was pressed, what left and what the exchange held stand side by side in `faults.json` (`seen.yes`, `seen.sent`, `seen.truth`), with a picture.

- **The app is wrong:** repair it at its source with a test that fails without it. Then play the one mood that found it, and not everything.
- **The robot is wrong:** a button got new words, or there is a new way to send. Teach it in the same pull request, with a test. Never teach the judge to look away.
- **You can't tell:** don't call it chance. An amount that was wrong once is named in project-state, with the folder.
- **`NOT TESTED`** means that nothing the rule judges came up. It is never "fine": try that one by hand.
- **Near money** it stays private until it is repaired: no step, no amount and no rule's name in an issue, a commit or a pull request here.

A step without a button (`price: BTC, 1.1`, `lost answer`, `elsewhere closes`) is the world around the app.

**It can't see** whether something is easy to use, looks right or is missing. It draws no lines and drags none on a chart, and it doesn't open the pages beside the app (Get paid, the partner's desk, payouts). The real exchange and real wallets it never meets.

**Where it has been.** `Reached 41 of 54 situations (desk 38, phone 21). Never: …` counts moments of a trader's day, such as a stop moved while the price jumps (`SITUATIONS` in [tested.mjs](tested.mjs)). Each game begins at the next of the `STARTS` in [world.mjs](world.mjs), or all at one with `--start "ten trades"`. The night begins where the last one came least. What you built and no situation names is played by chance: give it a line there.

## What you built gets a rule when it is

- a fact that the exchange or a service also holds: both have to agree within seconds,
- something that may never happen without a press, or twice,
- a wait that has to end.

1. What the page shows: read it in `look` in [rules.ts](rules.ts), and give the comparison a line in `agrees`: true, false, or null when it can't be seen. Then `export const yourRule = within(12, 'yours')`. What only the exchange and the sent orders can tell goes into [judge.mjs](judge.mjs), with a test.
2. Its words, and whether it is near money: `RULES` in [tested.mjs](tested.mjs). When it has something to judge: `MET`, in the same file. The promise of a feature that it judges whole: `keeps`, beside its words.
3. A planted fault it has to catch: [plants.mjs](plants.mjs). **A rule without one isn't finished,** because a blind rule is always green. If its moment is rare, let the plant say where its games begin (`start`), how long they last (`minutes`) or what comes next for an order that waits (`turn`). `plants.test.mjs` fails for a rule without one.
4. If random presses hardly reach it, a step a person takes: [moves.ts](moves.ts). If it needs a trade or an order to begin with: a line in `STARTS` in [world.mjs](world.mjs).

## What catches you out

- The exchange in a game is as rough as the real one: a stop sent with an order works only once that has filled whole, so our own service has to cover the parts. On the beta the exchange does that itself, and `--like-beta` plays it so. The switch (`TEST_VENUE_LIKE_REAL`) reaches only an exchange on made-up prices.
- `fills half, nothing there` in the weather of a report means that the step came and no order waited. Only `done` and `with a stop` were a test.
- `rules.ts` may export only rules and the one list of `actions`. Its `extract` runs in the page and can't wait for an answer, so what the exchange holds is fetched beside it by [ears.js](ears.js).
- In the money rooms the person's own wallet signs by itself, as on the beta, so the robot really moves TEST dollars. A transfer is on its way for some 15 seconds, and `slow chain` makes that half a minute: `onItsWayOnce` judges only then. What left is read off the chain and the exchange ([moved.mjs](moved.mjs)), never off the browser. A double that hides behind a second payment of the same amount to the same address, which never left, goes unseen.
- Where two people share a browser each has things only they have: a name, a wallet, an alert, a level on the chart and an amount they type ([play.mjs](play.mjs)). `nothingOfAnother` looks for those of the other one in every text and field, and in what is painted on a chart. Something new that belongs to one person needs a mark there, or the robot can't know it. `own …` in the report says which of them it ever saw of whoever was in: what it never sees there it couldn't find under the next one either.
- It is read a few times a second, and a thing has to stand there for 1.5 seconds. A flash that is shorter goes unseen.
- On the phone each sheet says which page it is (`data-page`). A page that isn't under `works` in [moves.ts](moves.ts) is one the robot only got lost in, and it closes it: a new page to trade or to move money on belongs in that list.
- On the phone Home says what a trade is worth, and the coin's page, Close and Pro say how large it is: `sizes` in [rules.ts](rules.ts) reads those three. Their words are found by pattern, so after a change to them play `plants "another size"`, or the rule may have gone blind.
- `steps.txt` in a hunt's folder is every step of every game: read it to see where the time went and which doors were never found.
- On the phone a thumb holds to send, so `holds` in [moves.ts](moves.ts) stays on the button, and now and then lets go too early: then nothing may be sent.
- Steps of our own are told apart by their name alone, so each kind of weather has its own.
- Bombadil only logs a step of ours that fails. `ownStep` writes it down, and `ourStepsWork` turns red.
- "An order nobody pressed" can also be a press that the robot didn't hear, because a button got new words or a new way to send was built. `yes` and `sent` under `seen` in `faults.json` show both side by side, with the picture of the review. Teach [ears.js](ears.js) the new way, never the judge to look away.
- What is wrong only counts in good weather, so each minute begins with storms and ends calm (`rough` in [moves.ts](moves.ts)).
- A fault is made short by playing it again ([shorten.mjs](shorten.mjs), [again.ts](again.ts)), not with Bombadil's own `shrink`: that one presses on at once and stops with the last press, so a rule with a clock never broke again. A new rule `within(…)` needs its name as `as` in `RULES`, or nobody waits for it. `tries` in `faults.json` says what each try gave.
- "It came right again" must be seen. A list that is out of sight is no proof, so `wrongFor` counts on.
- The trading key belongs to one sign-in. All runs share it through the jar in [play.mjs](play.mjs).
- Never `--quest-upload`: it sends what was played to somebody else.
