# How a trader's work fits together

A trader follows one idea from finding it to the last cent it earns or costs. Changing screens, keys or windows never silently changes the account, market, amount or order they meant.

**Before you plan a change, ask for the feature:** `pnpm feature "<name>"` prints its record, where it stands in the code now and everything that shares a state with it ([how](features.md)). This page holds what is true across features. These are **targets**: whether a version meets one, its code and a walk on that commit say. What may be built stands in the [app rules](../../AGENTS.md), what a passing walk proves in the [journey guide](build-slice.md).

**How it is built.** One engine (`live/`) and one contract (`plug.ts`) stand behind three faces: the desk (`ui/desk`), the rest of the desktop (`ui/glass`) and the phone (`ui/phone`, for a window or screen side under 600 pixels). Paths here start at `apps/customer/src/next/`. A reading is known, old, loading or unknown, and unknown is never shown as zero.

## Follow the selection

1. **Enter.** Name the person, the account, its mode and what is allowed ([routes](../../apps/customer/src/next/places.ts), [account views](../../apps/customer/src/next/ui/account-scope.ts)). After an account change nothing of the old one can be seen, reviewed or sent.
2. **Find.** Home, Markets, Watchlist, Scanner, Search and alerts all start research. Carry the exact listing and why it was chosen. A market's name such as LINK opens the market. A list that reorders under a press never picks the new occupant of the row.
3. **Investigate.** A panel follows a market, sends one, stands alone or covers the whole account ([kinds](../../apps/customer/src/next/ui/desk/boxes/kinds.ts)). A group's market and a chart's interval are two things. A [layout sentence](../../apps/customer/src/next/ui/desk/boxes/say.ts) and the Add command mean the same panel by the same word.
4. **Return.** A preset that was opened on purpose keeps the person's own desks. An ordinary return restores their choice at that width ([saved desks](../../apps/customer/src/next/ui/desk/boxes/store.ts), [walk](../../apps/customer/tests/real-app/next-boxes-venue.pw.mjs)). Never an approval, a review or an unsent order.

### Name the mode before you trust a number

| Mode                                        | Can it trade?                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `practice`, `test`                          | Yes, without real money: our own simulated exchange, or a public test network                                      |
| `watching` somebody's public account        | No. Every draft is refused, also one reviewed before the switch                                                    |
| Visitor                                     | Looks. A trade leads to the door                                                                                   |
| Copy of a public account                    | Yes, on practice money. Its waiting orders are real to it and can fill. Forgetting the address leaves them working |
| Replay, recorded trade, chart playback      | Only a "what if". The account never changes                                                                        |
| Frozen account                              | Closing only, and only where this browser could already trade                                                      |
| Practice and test features (`copy`, `runs`) | Absent elsewhere, so a screen without them is right                                                                |

Three ways in stand outside `places.ts`: `/walk-away`, a public page without the app or a sign-in; links from a mail; and fragments such as `#take=` and `#pay=`, which leave the address at once and move nothing by being opened.

## Name the target before you change it

The desk shows several markets at once. Most mistakes come from code that asks for "the market" or "the chart" and gets the wrong one.

| What people see                       | What it decides                                                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The order's market, **group 1**       | The main ticket and everything linked to it, in every window of this desk                                                                              |
| A research group, **2 to 6**          | Every panel in that group, on every desk of this person. A ticket in it moves too                                                                      |
| A chart set to **Alone**              | Only itself                                                                                                                                            |
| The **selected** chart                | The panel that has the keyboard. Remember its panel id and exact listing before Search takes the keyboard. ETH spot and ETH perpetual are two listings |
| A highlighted result, a resting mouse | Nothing. They may show a preview                                                                                                                       |

The first chart, the largest chart and the order's market are not substitutes for the selected chart. When a target is gone, has changed or could be two things, change nothing, say why and let the person choose. The desk already asks such questions: `askTicket` in [the desk](../../apps/customer/src/next/ui/desk/index.tsx) and [a price from another market](../../apps/customer/src/next/ui/desk/PriceFrom.tsx). With no chart selected, a fallback is fine if the result names it.

| Action                                           | It changes                                                                                              | It leaves alone                                                                                                 | Decided in, and the test to extend                                                                                                          |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Add or take off a study from Search              | The selected chart, named before Enter                                                                  | Every other chart, also one of the same listing, and the order                                                  | [Search on the desk](../../apps/customer/src/next/ui/desk/Commands.tsx), [test](../../apps/customer/src/next/ui/desk/search-scans.test.tsx) |
| `alert 1800` without a market                    | One alert on the selected chart's listing. `alert btc 60000` means BTC, whatever is selected            | Charts, groups and the order                                                                                    | [`alertLine`](../../apps/customer/src/next/base/command/typed.ts), [test](../../apps/customer/src/next/base/command/command.test.ts)        |
| Pick a market in a list                          | The group under **Sends a market to**. From another window, a pick that would move the order asks first | Other groups and every half-written order                                                                       | [Routing](../../apps/customer/src/next/ui/desk/boxes/Boxes.tsx), [test](../../apps/customer/src/next/ui/desk/boxes/list-target.test.tsx)    |
| Pick in History or Funding, or choose a position | The order's market, whatever the panel's group is                                                       | Every half-written order                                                                                        | [Routing](../../apps/customer/src/next/ui/desk/boxes/Boxes.tsx)                                                                             |
| Pick a price                                     | The limit of [one ticket](#which-ticket-takes-a-price). A single opening order loses its trigger        | Side, size, a typed stop, **Post only**, a ladder, the other drafts. A stop the desk only suggested moves along | [Which ticket](../../apps/customer/src/next/ui/desk/ticket-target.ts), [test](../../apps/customer/src/next/ui/desk/kept-drafts.test.tsx)    |
| Press a trading key                              | The selected chart's market, else the order's. Several tickets on it: ask which                         | The other tickets, and what lies under the mouse                                                                | [Desk keys](../../apps/customer/src/next/ui/desk/DeskKeys.tsx), [test](../../apps/customer/src/next/ui/desk/stop-keys.test.tsx)             |
| Undo                                             | The editor that has the keyboard: text, then the drawing, then the layout                               | Orders, and a group's market, which no undo brings back                                                         | [Drawings](../../apps/customer/src/next/ui/desk/chart/drawings.ts), [saved desks](../../apps/customer/src/next/ui/desk/boxes/store.ts)      |
| Save, rename or remove a desk                    | That one desk                                                                                           | Every desk another tab saved, and what each tab shows                                                           | [Browser storage](../../apps/customer/src/next/live/kept.ts), [test](../../apps/customer/src/next/ui/desk/boxes/store.test.ts)              |

**Two tabs share one saved list.** Read what the browser holds now and change only your own entry in it. Writing back the list this tab loaded earlier deletes the other tab's work; `edit` in [saved scans](../../apps/customer/src/next/ui/desk/parts/scans.ts) shows the pattern. Unsent orders stay in the [memory of one page](../../apps/customer/src/next/ui/desk/drafts.ts), never in storage.

**A window of its own** ([window.ts](../../apps/customer/src/next/ui/desk/boxes/window.ts)) belongs to the desk that opened it and closes with it. Trading keys, Search and the review live in the main window; the other one forwards only the key that opens Search, and holding a row's button there never confirms.

### Which ticket takes a price?

1. In Loss mode with the [stop picker](../../apps/customer/src/next/ui/desk/parts/Ticket.tsx) active, a plain price on that listing sets the stop. **Buy limit here** and **Sell limit here** name a side; changing sides [clears the old stop and target](../../apps/customer/src/next/ui/desk/parts/plan.ts).
2. A ticket on that listing that can be seen takes the price. With none in sight and another market on the desk, the desk asks before it switches, even if a ticket for it lies behind a tab. **Keep BTC** changes nothing.
3. A ticket behind a tab takes it only when it is the only one for the desk's own market. Several: the person [chooses once](../../apps/customer/src/next/ui/desk/ticket-target.ts), by a click into the size field or Enter there. Tab alone chooses nothing, and a review opened meanwhile uses the old limit.

### Work out a case nobody has written down

Name the target, then what must stay. Answer each case before you read its result.

1. **Two ETH perpetual charts, 5m and 1h, the 1h one selected. Search `macd`, Enter.** Only the 1h chart gets it, wherever it stands. One Undo takes it off.
2. **An ETH spot chart is selected, the order is on BTC. Search `alert 1800`.** The result names ETH spot. Nothing is set before Enter, and the order stays as typed.
3. **The selected ETH chart is in group 2 and Search is open. Another window sends SOL to group 2. Enter on `macd`.** No chart gets it. Say that the chart changed and let the person choose again.
4. **BTC order for 777 with a stop. Scan is open in its own window, in group 1. Pick ETH.** The order stays on BTC until the person says yes. With the list in group 2 the research chart shows ETH at once and nobody is asked.
5. **Two BTC tickets, limits 46,000 and 51,500. Press 59,000 in the book, then click the size field of the second.** The second says 59,000, the first still 46,000.
6. **Tab A saves a desk called Morning. Tab B, not reloaded, saves Evening. A removes Morning, then B edits Evening.** After reloading both, Evening is there with its edit and Morning has not come back.

### A saved scan

Its rules run again on fresh data each time. A market matches only when every condition was read; a failed one rules it out; a missing one makes it unknown, which is no match and is counted apart ([matches](../../apps/customer/src/next/ui/desk/parts/scan-matches.ts)). Never drop a condition to get a match.

- **Charts from a scan** fill only visible charts set to **Alone**, in a temporary copy of the desk that Undo takes away. A ranking that changed between preview and Enter asks for a new choice.
- **A watch** tells of a new match only after a complete miss with a current quote: miss, gap, match is one notice, match, gap, match is none ([test](../../apps/customer/src/next/ui/desk/parts/scan-watch.test.ts)). It ends with a reload, another desk or another account, and it authorizes no trade.
- **A short word** points to one saved row, not to its name. It opens today's preview and never a stored yes.

After a reload the desk, the rules and the word are back. The research copy, the drafts and the watch are not.

### Show that nothing else moved

A right result on the target is half the proof. Compare these field by field, before and after:

- each ticket: listing, side, unit, size, limit, trigger, stop, target, duration, **Post only**, ladder
- each panel: group, listing, interval, studies, and the names of all saved desks
- open orders, positions, fills, free money and alerts

Use distinct values, such as 777 in one ticket and 321 in the other, so a copied field shows. Reverse the panels once: a check that passes only because the right chart stood first proves nothing. Do it by key and by press, then go back with Esc or Undo and compare again. Three things make a check lie:

- **A press inside a chart's plot is a price press.** Select a chart by its interval button or from the keyboard.
- **The size field has another name when an order is sized by its loss:** **How much loss is okay?**
- **A second window is not a second tab.** For case 6 open a second page. A component test proves neither: say in the pull request what you ran.

Start with the nearest test, then a real browser. This step tries the study and the alert on the second chart; save it as `step.js` outside the repository. `--own-prices` keeps the prices still ([`walk.mjs`](../../tooling/walk/walk.mjs)).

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
print('before', await seen());
for (const words of ['macd', 'alert 1800']) {
  await charts.nth(1).locator('canvas[tabindex]').focus();
  await page.keyboard.press('Control+k');
  await page.locator('dialog[open] input').first().fill(words);
  await page.waitForTimeout(800);
  print(words, await page.locator('dialog[open] [role=option]').first().innerText());
  await page.keyboard.press(words === 'macd' ? 'Enter' : 'Escape');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  print('after', await seen());
}
```

```sh
node tooling/walk/walk.mjs start /tmp/walk --branch <your pushed branch> --own-prices
node tooling/walk/walk.mjs do g<n> < step.js
node tooling/walk/walk.mjs stop g<n>
```

## One action, several ways in

An action is a verb, an exact target and its inputs: reduce this account's ETH long by half. A row, a key, Search and a saved word keep those facts and reach the same review. The one exception is holding **Half** or **Close** on a position's row, which can only make it smaller.

- The words that find an action in Search find it in the item's **Actions** too. A near match never becomes a guess about money. Text fields own the ordinary editing keys.
- Permission is not an order. A saved word or a link never confirms.
- The [Raycast extension](../../apps/raycast/README.md) reads a public exchange address, so it knows nothing of a practice account and sends nothing.

**Add one command everywhere.** For a destination, follow **Test an idea**: define the [place and its names](../../apps/customer/src/next/base/lab-of.ts) once, with a stable id. It reaches two lists: [Search in the rooms](../../apps/customer/src/next/ui/room-command.ts), for Home, Markets and the phone, and [Search on the desk](../../apps/customer/src/next/ui/desk/Commands.tsx), which gives its own selection through `here` and `visit`. Extend both tests, [rooms](../../apps/customer/src/next/ui/room-command.test.ts) and [desk](../../apps/customer/src/next/ui/desk/search-lab.test.tsx): with ETH selected, with nothing selected, in a read-only view, and gone between preview and Enter. For an action on a result start in [rows](../../apps/customer/src/next/base/command/rows.ts), for a typed one in [typed](../../apps/customer/src/next/base/command/typed.ts) and [deeds](../../apps/customer/src/next/base/command/deeds.ts). Orders from the desk and from the rooms use the same [ticket terms](../../apps/customer/src/next/base/ticket-terms.ts).

## Follow what actually happened

| Question                   | What must hold                                                                                                                                                 | Walks and code                                                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What am I risking?         | Mark, last, bid, ask and trigger are named. Booked loss, loss to the stops, fees and a price gap stand apart. A stop or a daily limit guarantees no exit price | [Sizing](../../apps/customer/tests/real-app/next-risk-venue.pw.mjs), [terms changing](../../apps/customer/tests/real-app/next-requote-venue.pw.mjs)    |
| Can I rely on this?        | A fresh quote doesn't make an account fresh. What is missing or old is named, with its age                                                                     | [Account questions](../../apps/customer/src/next/base/command/account-question.ts)                                                                     |
| Did it fill?               | A lost reply is unresolved, stays in sight after a reload and is settled before anything is sent again                                                         | [Orders](../../apps/customer/src/next/live/orders/engine.ts), [reserved funds](../../apps/customer/tests/real-app/next-held-venue.pw.mjs)              |
| Am I protected?            | Only active exits count, up to what has filled. A waiting stop protects nothing yet. A change that would lose cover is refused                                 | [Partial fills](../../apps/customer/tests/real-app/next-exits-venue.pw.mjs), [closing](../../apps/customer/tests/real-app/next-flat-venue.pw.mjs)      |
| Where did the money go?    | One debit, one credit, one receipt, for the account that started it. A grant is no profit                                                                      | [Transfer](../../apps/customer/tests/real-app/next-transfers-venue.pw.mjs), [redelivery](../../apps/customer/tests/real-app/next-pending-venue.pw.mjs) |
| Why did my balance change? | Fills by trade, fees, funding and transfers add up in exact units before anything is rounded                                                                   | [Funding](../../apps/customer/tests/real-app/next-funding-venue.pw.mjs), [replay](../../apps/customer/tests/real-app/next-replay-venue.pw.mjs)         |

**After an interruption.** A draft, a [press still being checked](../../apps/customer/src/next/live/orders/pressed.ts) and a [request that may have gone out](../../apps/customer/src/features/trade/venue/unanswered.ts) are three states; a missing draft proves nothing about sending. Match the account and the original review to the exchange's order, fills and protection before another attempt. A practice deposit belongs to the account it [names](../../apps/customer/src/next/live/moves/sending/sending.test.ts), also when another browser [starts over](../../packages/venue-practice/src/deposit-switch.test.ts) meanwhile.
