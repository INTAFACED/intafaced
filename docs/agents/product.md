# How a trader's work fits together

A trader should be able to follow one idea from discovery to the last cent it earns or costs. Changing screens, input devices or windows must never silently change the account, market, amount or order they meant.

These are **behaviour targets**. To describe a particular version, check its code and the result of the relevant journey on that version. A target may still lack a control or a test. The [app rules](../../AGENTS.md) govern what may be built and the [journey guide](build-slice.md) explains what a passing walk proves.

**Before you plan a change, ask for the feature:** `pnpm feature "<name>"` prints its record, where it stands in the code now, and everything that shares a state with it ([how](features.md)).

## Follow the selection

1. **Enter.** Identify the person, account, mode and permissions. Keep a public view, a practice copy and a replay distinct. A copy can have working orders. Clearing a watched address does not settle those orders. After an account change, an old review must never be actionable. Start at [routes](../../apps/customer/src/next/places.ts) and [account views](../../apps/customer/src/next/ui/account-scope.ts).
2. **Find.** Home, Markets, Watchlist, Scanner and alerts can all start research. Carry the chosen instrument and the reason for the selection. A market name such as LINK opens the asset. Grouping panels needs an explicit action. A change to ranks while the user presses a row must not select its new occupant.
3. **Investigate.** Each [panel](../../apps/customer/src/next/ui/desk/boxes/kinds.ts) has a scope. Distinguish a list sending a selection, a panel following it, an independent chart and an account-wide warning. [Name the target](#name-the-target-before-you-change-it) before changing any of them. Keep the group's symbol separate from each chart's timeframe. Order book shows levels. Depth shows cumulative liquidity. A [layout sentence](../../apps/customer/src/next/ui/desk/boxes/say.ts) and an Add command should agree on the panel.
4. **Return.** Opening a preset explicitly should preserve the user's saved work. A normal return should restore their choice at that screen size. Recover detached panels on a remaining screen after interruption. Restore layout preferences without reviving authorization. See [saved desks](../../apps/customer/src/next/ui/desk/boxes/store.ts) and the [order box walk](../../apps/customer/tests/real-app/next-boxes-venue.pw.mjs).

## Name the target before you change it

This part is about the desk, where several markets can be on screen at once. Most mistakes here come from code that asks for "the market" or "the chart" and gets the wrong one.

| What people see                       | What it decides                                                                                                                                             |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The order's market, **group 1**       | The main ticket and everything linked to it, in every window of this desk. A Scanner in another window that says group 1 still means this order.            |
| A research group, **2 to 6**          | Every panel in that group, on every desk of this person. A ticket in it moves too.                                                                          |
| A chart set to **Alone**              | Only itself.                                                                                                                                                |
| The **selected** chart                | The panel that has the keyboard. Remember its panel id and its exact listing before Search takes the keyboard. ETH spot and ETH perpetual are two listings. |
| A highlighted result, a resting mouse | Nothing. They may show a preview.                                                                                                                           |

The first chart in the layout, the largest chart and the order's market are not substitutes for the selected chart. When a target is gone, has changed or could be two things, or the account changed meanwhile, change nothing, say why and let the person choose. The desk already has such questions: `askTicket` in [the desk](../../apps/customer/src/next/ui/desk/index.tsx) and [a price from another market](../../apps/customer/src/next/ui/desk/PriceFrom.tsx). Use them before you write a new one. With no chart selected, a fallback is fine if the result names it.

**Run the row's check on your revision first.** These are targets, so a row may not hold there yet. If it fails, that is the gap to close. If it holds, keep it that way.

| Action                                                  | It changes                                                                                                                                                                                                                                         | It leaves alone                                                                                                              | Decided in, and the test to extend                                                                                                                                                                               |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add or take off a study from Search                     | The selected chart, named in the result before Enter                                                                                                                                                                                               | Every other chart, also one of the same listing, and the order                                                               | [Search on the desk](../../apps/customer/src/next/ui/desk/Commands.tsx), [its test](../../apps/customer/src/next/ui/desk/search-scans.test.tsx)                                                                  |
| `alert 1800` without a market                           | One alert on the selected chart's listing, named in the result. `alert btc 60000` means BTC, whatever is selected. The alert keeps its listing when the chart moves on.                                                                            | Charts, groups and the order                                                                                                 | [`alertLine`](../../apps/customer/src/next/base/command/typed.ts), [its test](../../apps/customer/src/next/base/command/command.test.ts)                                                                         |
| Pick a market in a list                                 | The group under **Sends a market to**. From another window, a pick that would move the order says so and waits for a yes.                                                                                                                          | Other groups and every half-written order                                                                                    | [Panel routing](../../apps/customer/src/next/ui/desk/boxes/Boxes.tsx), [its test](../../apps/customer/src/next/ui/desk/boxes/list-target.test.tsx)                                                               |
| Pick a limit price                                      | The limit of [one ticket](#which-ticket-takes-a-price) on the listing. A visible match comes first. With several, wait for a choice. Ask before switching the desk market. A single opening order loses its trigger and rests at the chosen price. | Side, size, a typed stop, **Post only**, a ladder and the other drafts. A stop the desk only suggested moves with the price. | [Price and ticket](../../apps/customer/src/next/ui/desk/index.tsx), [which ticket](../../apps/customer/src/next/ui/desk/ticket-target.ts), [its test](../../apps/customer/src/next/ui/desk/kept-drafts.test.tsx) |
| Press a trading key                                     | The selected chart's market, else the order's. With several tickets on it, ask which.                                                                                                                                                              | The other tickets, and anything under a resting mouse                                                                        | [Desk keys](../../apps/customer/src/next/ui/desk/DeskKeys.tsx), [its test](../../apps/customer/src/next/ui/desk/stop-keys.test.tsx)                                                                              |
| Save, rename or remove a desk while another tab is open | That one desk                                                                                                                                                                                                                                      | Every desk the other tab saved, and what each tab shows                                                                      | [Saved desks](../../apps/customer/src/next/ui/desk/boxes/store.ts), [browser storage](../../apps/customer/src/next/live/kept.ts), [its test](../../apps/customer/src/next/ui/desk/boxes/store.test.ts)           |

**Two tabs share one saved list.** Before writing, read what the browser holds now and change only your own entry in it. Writing back the whole list this tab loaded earlier deletes the other tab's work. `edit` in [saved scans](../../apps/customer/src/next/ui/desk/parts/scans.ts) shows the pattern. Unsent orders are different: they stay in the [memory of one page](../../apps/customer/src/next/ui/desk/drafts.ts) and never go into storage or to another tab.

### Which ticket takes a price?

Start with BTC on the desk. First check what the trader is editing.

- With the [stop picker](../../apps/customer/src/next/ui/desk/parts/Ticket.tsx) active in Loss mode, a plain price on that listing sets the stop. Escape cancels the pick. The chart menu’s **Buy limit here** and **Sell limit here** specify a side. Changing sides [clears the previous stop and target](../../apps/customer/src/next/ui/desk/parts/plan.ts).
- For an ordinary limit, try a BTC ticket behind a tab. Pick a BTC level. The only BTC ticket can take it there. Now put an ETH ticket behind a tab in group 2, leave BTC on the desk and pick an ETH level. With no visible ETH ticket, check for the switch question first. Choose **Keep BTC** and verify both drafts. Show the ETH ticket and repeat. Only ETH should change.
- Trace `at` in [the desk](../../apps/customer/src/next/ui/desk/index.tsx) before `seats` in [drafts](../../apps/customer/src/next/ui/desk/drafts.ts). The first checks the desk market or a visible match. The second prefers visible matches and only then considers hidden ones. With no ticket for the desk market, ask the person to open one. With a tie, [choose once](../../apps/customer/src/next/ui/desk/ticket-target.ts). Tabbing past a field takes nothing. Review while the price waits must use the old limit.

### Work out a case nobody has written down

Name the target, then what must stay. Try to answer each case before you read its result.

1. **Two ETH perpetual charts, 5m and 1h. The 1h chart is selected. Search `macd`, Enter.** Only the 1h chart gets it. Swapping the two panels changes nothing about that. One Undo takes it off again.
2. **An ETH spot chart is selected and the order is on BTC. Search `alert 1800`.** The result names ETH spot. Nothing is set until Enter, and the BTC order stays as typed.
3. **The selected ETH chart is in group 2 and Search is open. A list in another window sends SOL to group 2. Enter on `macd`.** No chart gets the study. Say that the chart changed and let the person choose again.
4. **BTC order for 777 with a stop. Scan is open in its own window, in group 1. Pick ETH.** The order stays on BTC until the person says yes to the switch. With the list in group 2 the research chart shows ETH at once and nobody is asked.
5. **Two BTC tickets, limits 46,000 and 51,500. Press 59,000 in the book, then click into the size field of the second.** The second now says 59,000 and the first still 46,000. Nobody types the price again. From the keyboard, the first Enter in a ticket chooses it. Only a second Enter opens the review.
6. **Tab A saves a desk called Morning. Tab B, not reloaded, saves Evening. Tab A removes Morning, then B edits Evening.** After reloading both, Evening is there with its edit. Morning has not come back.

**Pick first, then open Search.** Start with a BTC chart focused in the main window. Pick ETH in a detached group 2 Scanner, then press Ctrl/⌘ K there. The [popup](../../apps/customer/src/next/ui/desk/boxes/window.ts) forwards only the key. Check [focus in the main window](../../apps/customer/src/next/ui/desk/chart-focus.ts) before Search takes it. The group received ETH. Which chart did Search capture? With no focused chart, check the first layout chart for a study and the desk market for an unnamed alert. Refocus the ETH chart in the main window and repeat. Check the exact listing, chart number and unchanged BTC ticket each time.

### Follow a saved scan through Search

Keep BTC in the ticket. Pick an ETH chart by its interval control, by focusing its canvas with the keyboard or by pressing the empty space between toolbar controls. Try Ctrl K or ⌘ K, then `alert 1800`. Check which listing is named. Escape back to the original control, reopen Search without clicking and try `macd`. Repeat from the BTC ticket's Size field. The alert should now say BTC. After dismissing Search, check the caret and selection in that field. Check the [focused chart](../../apps/customer/src/next/ui/desk/chart-focus.ts), keyboard focus and draft separately. Hover alone should never change the answer.

For a repeatable research session, put three charts on **Alone**. Type `btc leaders charts and notify`. This is a [specific preset](../../apps/customer/src/next/ui/desk/parts/research-commands.ts). For other conditions, set and save them in Scanner. Never drop a restriction to get a match.

- Require a better return than BTC over four completed hours, higher volume in the last completed hour than in the one before it and hourly RSI 14 below 40. [Unknown](../../apps/customer/src/next/ui/desk/parts/scan-matches.ts) is different from a confirmed miss. A current quote alone cannot fill a missing hour.
- In Actions, give the result a short word. Change the prices before using it. Expect a fresh preview. Change the ranking after preview and before Enter. Require a new choice. Only the intended independent charts may move, even if a winner already appears elsewhere. [Test the destination and Undo](../../apps/customer/src/next/ui/desk/search-scans.test.tsx).
- With a scan preview open, let prices arrive without typing. A stale leader stays unknown while the next confirmed match can appear. Inside Search, **Ctrl+.** (Mac **⌘.**) after opening charts should show the new preview and wait for Enter. After starting a watch, repeat must never stop it. From a chart preview, **Actions → Open scan rules** should lead to Scanner even without a match.
- When the list is empty, Enter must leave the desk alone. Use **Actions → Watch BTC leaders without changing charts** or type `watch btc leaders`. The saved scan row in `my scans` should say **Watching on this desk**. After reload, expect **Watch off**. Reopen the short word and check the current ranking before restarting the watch.
- The open desk watches all qualifying markets, including a fourth beyond the chart limit. [Drive a confirmed miss followed by a match](../../apps/customer/src/next/ui/desk/parts/scan-watch.test.ts). Expect one notice. Test a gap and a return to the same match separately. Closing Search keeps the watch. Undo changes the layout. Use `stop watching btc leaders` to stop the watch. Switching accounts or leaving the desk must end it too. No trade, price alert or background notification is authorized.

### Show that nothing else moved

**Reopen tomorrow.** Check these separately in the same browser as the same person, before running any shortcut.

| What was saved                                                               | What to check after reload                                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Desk](../../apps/customer/src/next/ui/desk/boxes/desks.ts)                  | Reopen the source layout at the same width. The temporary research copy, unsent drafts and approval do not come back.                                                                                              |
| [Scan](../../apps/customer/src/next/ui/desk/parts/scans.ts)                  | The plain result opens the rules in Scanner. The [charts result](../../apps/customer/src/next/ui/desk/parts/scan-matches.ts) ranks fresh matches for visible independent charts using saved intervals and studies. |
| [Short word for a result](../../apps/customer/src/next/base/command/rows.ts) | Resolve the saved row ID again. A new scan with the same name has a different ID. A word for the combined preset should preview today’s matches before starting a new watch.                                       |
| [Watch](../../apps/customer/src/next/ui/desk/parts/scan-watch.ts)            | No watch returns. Switching to another named desk ends it too. The temporary research copy belongs to the original desk. A rename, rule change or deletion ends the old watch.                                     |

If the scan has no saved chart settings, type `name charts` or choose **Actions → Check matches for charts**. Expect the intervals and studies on the visible independent charts now. With none, expect help setting a chart to **Alone**. Unreadable saved settings still block the scan.

For a notice, require a current quote and a miss with every condition readable. One failed condition can exclude a listing even when another reading is missing. That exclusion alone cannot arm a notice. Compare match → gap → match (quiet) with complete miss → gap → match (one notice).

A right result on the target is half the proof. Read these before and after, and compare them field by field:

- each ticket: listing, side, unit, size, limit, trigger, stop, target, duration, **Post only** and ladder
- each panel: group, listing, interval and studies, and the names of all saved desks
- open orders, positions, fills, free money and alerts

Use distinct values, such as 777 in one ticket and 321 in the other, so that a copied field shows. Reverse the panel order once: a check that passes only because the right chart stood first proves nothing. Do the action by key and by press. Then go back with Esc or Undo and compare again.

Start with the nearest test, from `apps/customer`:

```sh
node_modules/.bin/vitest run src/next/ui/desk/kept-drafts.test.tsx -t 'one is chosen for the pressed price'
```

Then try it in a real browser. Start a tester with [`walk.mjs`](../../tooling/walk/walk.mjs), with `--own-prices` so that prices stand still. This step tries the study and the alert on the second chart. Save it as `step.js`, outside the repository:

```js
await page.goto('https://beta.intafaced.com/trade/futures?symbol=BTC-PERP');
const order = page.locator('form.orderForm').first().getByRole('textbox').first();
await order.fill('777');
const charts = page.locator('[data-box]:has(.chart)');
const seen = async () => ({
  order: [
    await page.locator('.ticket').first().getAttribute('data-market'),
    await order.inputValue(),
  ],
  charts: await charts.evaluateAll((all) =>
    all.map((x) => [x.querySelector('.chart').dataset.market, x.textContent.includes('MACD')]),
  ),
});
const ask = async (words) => {
  await charts.nth(1).locator('canvas[tabindex]').focus();
  await page.keyboard.press('Control+k');
  await page.locator('dialog[open] input').first().fill(words);
  await page.waitForTimeout(800);
  print(words, await page.locator('dialog[open] [role=option]').first().innerText());
};
print('before', await seen());
await ask('macd');
await page.keyboard.press('Enter');
await page.waitForTimeout(800);
print('after', await seen());
await ask('alert 1800');
```

```sh
node tooling/walk/walk.mjs start /tmp/walk --branch <your pushed branch> --own-prices
node tooling/walk/walk.mjs do g<n> < step.js
node tooling/walk/walk.mjs stop g<n>
```

`macd` has to name the second chart and change only that one. `alert 1800` has to name that chart's market. The order has to say the same before and after.

Three things that make a check lie:

- **A press inside a chart's plot is a price press.** Select a chart by its interval button or from the keyboard.
- **The size field has another name when an order is sized by its loss:** **How much loss is okay?**
- **A second window is not a second tab.** **Own window** in a panel's menu and **In its own window** under Desks belong to the desk that opened them. A tab shares only what the browser stores. For case 6 open a second page, save a different desk in each, and reload both. A component test proves neither, so say in the pull request which of them you ran.

## One action, several ways in

Describe an action by its verb, exact target and inputs. For example, reduce this account's ETH long by half. A row, shortcut, Search or saved word should preserve those facts. Use the existing [command engine](../../apps/customer/src/next/base/command/command.ts), [room entry](../../apps/customer/src/next/ui/room-command.ts) and [desk entry](../../apps/customer/src/next/ui/desk/Commands.tsx). The phone and the rest of desktop have their own layouts. Desk-only controls belong on the desk.

- Offer the actions that make sense for the selected item. Keep the selection stable as replies arrive. The words that find an action in Search, such as `alert` or `notify`, should find it in that item's **Actions** too. Back out to the same result. Let text fields own normal editing keys. Ask about ambiguous speech, price, units or market. Do not guess a money action from a near match.
- Show the intended account, side, quantity, terms, cost and protection before committing. Permission is separate from placing an order. Check the price and position again if they change. A saved word or link cannot confirm. The deliberate exception in the app rules is holding **Half** or **Close** on a position row. That gesture can only shrink the position.
- The separate [Raycast extension](../../apps/raycast/README.md) reads a public exchange address. It cannot inspect a private practice session or place orders. Compare its [answers](../../apps/raycast/src/engine/agrees.test.ts) only on equivalent inputs.

### Add one command across screens

For a destination, follow **Test an idea**. With ETH selected, opening it should take ETH to the editor. It starts no test and sends no order.

1. Define the [Place and its names](../../apps/customer/src/next/base/lab-of.ts) once. Keep a stable ID for saved words. Separate exact phrases from aliases that might also name a market. Check mode, permissions and service availability.
2. Supply it to both lists of places. [Room Search](../../apps/customer/src/next/ui/room-command.ts) serves [Home and Markets](../../apps/customer/src/next/ui/glass/found.tsx) and [phone](../../apps/customer/src/next/ui/phone/finds.tsx). The [connected desk](../../apps/customer/src/next/ui/desk/Commands.tsx) supplies its own selection and navigation. Follow `labPlaces` and its `here` and `visit` callbacks.
3. Pair the [room tests](../../apps/customer/src/next/ui/room-command.test.ts) with the [desk tests](../../apps/customer/src/next/ui/desk/search-lab.test.tsx). Try `strategy` with ETH selected and again with no listing. Remove availability between preview and Enter. Check the page, exact listing, untouched ticket and zero reviews or sends. Repeat in a read-only view and test Back on each screen.

For an action on a selected result start in [rows](../../apps/customer/src/next/base/command/rows.ts). For a typed instruction check [typed](../../apps/customer/src/next/base/command/typed.ts) and [deeds](../../apps/customer/src/next/base/command/deeds.ts). For a trade, compare [desk input](../../apps/customer/src/next/ui/desk/look-up.ts) and room input through the same [ticket terms](../../apps/customer/src/next/base/ticket-terms.ts) and fresh review.

## Follow what actually happened

| Question                   | Expected behaviour                                                                                                                                                                                                | Where to start checking                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What am I risking?         | Distinguish mark, last, bid, ask and trigger. Separate booked loss, estimated loss to stops, fees and a price gap. A daily cutoff does not guarantee an exit price.                                               | [Sizing](../../apps/customer/tests/real-app/next-risk-venue.pw.mjs), [terms changing](../../apps/customer/tests/real-app/next-requote-venue.pw.mjs)                                                          |
| Can I rely on this answer? | A fresh quote does not make a cached account fresh. If an input is missing or old, say what cannot be checked. Label any historical amount with its age. Never present old protection or loss as current.         | [Account questions](../../apps/customer/src/next/base/command/account-question.ts), [Search results](../../apps/customer/src/next/base/command/rows.ts)                                                      |
| Did it fill?               | Correlate the original request, working remainder, fills and exits. A lost reply is unresolved. Reconcile before offering another attempt. Keep an uncertain operation visible after a refresh.                   | [Order handling](../../apps/customer/src/next/live/orders/), [reserved funds](../../apps/customer/tests/real-app/next-held-venue.pw.mjs)                                                                     |
| Am I protected?            | Count only active exits covering the filled position. A waiting stop is not protection yet. Refuse a change that would silently lose coverage. Recheck both positions and orders after a close.                   | [Partial fills](../../apps/customer/tests/real-app/next-exits-venue.pw.mjs), [closing](../../apps/customer/tests/real-app/next-flat-venue.pw.mjs)                                                            |
| Where did the money go?    | Match source debit, recipient credit, fees and receipt once, including after reload. Track the intended account throughout. A practice restart must wait for pending transfers. Keep grants separate from profit. | [Practice venue](../../packages/venue-practice/src/), [transfer](../../apps/customer/tests/real-app/next-transfers-venue.pw.mjs), [redelivery](../../apps/customer/tests/real-app/next-pending-venue.pw.mjs) |
| Why did my balance change? | Group fills by trade. Compare realized result, fees, funding, adjustments and transfers in exact units before display rounding. Replay can change a hypothetical result only.                                     | [Funding](../../apps/customer/tests/real-app/next-funding-venue.pw.mjs), [replay](../../apps/customer/tests/real-app/next-replay-venue.pw.mjs)                                                               |

### Recover after an interruption

- **Order.** Distinguish a draft in memory, a [press still being checked](../../apps/customer/src/next/live/orders/pressed.ts) and a [possibly sent request](../../apps/customer/src/features/trade/venue/unanswered.ts). After reload match the account and original review to the venue order, fills and remaining protection. A missing draft proves nothing about delivery. [Check which actions the hold blocks](../../apps/customer/src/next/live/orders/engine.ts) before offering another attempt. A full market close has its own rules.
- **Practice deposit.** Test a [restart in a second tab](../../apps/customer/src/next/live/copy/runs.ts) while a payment is in flight. Separately, switch in another browser while the wallet is still signing. If the switch succeeds, check that a [payment naming its account](../../apps/customer/src/next/live/moves/sending/sending.test.ts) reaches the original account once. Match the transaction, receipt and both balances after reload. The [practice venue tests](../../packages/venue-practice/src/deposit-switch.test.ts) distinguish payments that carry the account from those that do not.

## Try one complete case

Use the isolated [partial-fill fixture](../../apps/customer/tests/real-app/next-exits-venue.pw.mjs). Follow the parent limit order and its two waiting exits. Switch to BTC while the original entry partially fills. Inspect the active reduce-only exits for the filled quantity separately from the waiting pair. Check that closing the position leaves no exit that could affect the next trade. This is evidence about the test venue only. For a changed behaviour, keep the relevant example and its proof together.
