/**
 * What features share. A state is something several of them read or change, with every place that has to agree about it. A way in is a list that a new
 * thing joins, with every file it touches. `pnpm feature` prints them and the gate checks each reference. The app never imports this file.
 */
interface State {
  readonly is: string;
  /** Every place that works it out or keeps it. A change to one is a change to all. */
  readonly places: readonly string[];
  readonly never?: string;
}
interface WayIn {
  readonly is: string;
  /** A file, or a file and what it has to say about the new thing where the name alone doesn't tell. */
  readonly touches: readonly (string | readonly [string, string])[];
  /** A record that changes one of these gets the list with its answer. */
  readonly with?: readonly string[];
  /** Words in the services' code that every such place holds. The command looks up which files they are. */
  readonly found?: readonly [string, string];
}
const NEXT = 'apps/customer/src/next';

const states = {
  position: {
    is: 'An open trade: side, size, entry, PnL, liquidation price.',
    places: [
      `${NEXT}/live/account.ts#positionOf`,
      'services/svc-trade/src/venue/user-venue-door.ts',
      'packages/venue-contracts/src/user-venue.ts',
    ],
    never: 'Is the exchange’s to say. We never correct it.',
  },
  protection: {
    is: 'Whether a stop closes all, part or none of a trade in time.',
    places: [
      'packages/venue-contracts/src/cover.ts#coverOfStops',
      `${NEXT}/live/account.ts#guardsOf`,
      `${NEXT}/live/orders/guards.ts#guardsOf`,
      `${NEXT}/base/cover.ts#coverOf`,
      'apps/customer/src/features/trade/risk/hurt.ts#coverOf',
      `${NEXT}/live/risk/walk.ts#walkOf`,
      'services/svc-trade/src/venue/urgent-notice-math.ts#StopCover',
      'packages/spendable/src/leave.ts#mayLeave',
    ],
    never: 'An exit that waits for its entry, was only asked for or failed never counts as protection.',
  },
  order: {
    is: 'What rests at the exchange or was sent and isn’t answered.',
    places: [
      `${NEXT}/live/account.ts#openOrders`,
      `${NEXT}/live/orders/pressed.ts#pressBook`,
      'services/svc-trade/src/venue/user-venue-door.ts',
    ],
    never: 'An order without an answer is unknown, never refused, and is never sent again under another name.',
  },
  ticket: {
    is: 'The order that is being written, one for each market.',
    places: [`${NEXT}/ui/desk/drafts.ts#makeDrafts`, `${NEXT}/ui/desk/ticket-target.ts#ticketChoice`, `${NEXT}/base/ticket-terms.ts`],
    never: 'Research on another market never changes it.',
  },
  selection: {
    is: 'The market in front, and the group a panel follows or sends to.',
    places: [`${NEXT}/ui/desk/boxes/store.ts#Store`, `${NEXT}/ui/desk/boxes/kinds.ts#sends`],
  },
  price: {
    is: 'Quotes, funding, book, prints and candles, each with its time.',
    places: [`${NEXT}/live/market.ts#quotes`, `${NEXT}/live/market.ts#candles`, 'services/svc-trade/src/venue/perp-facts.ts'],
    never: 'An old price says that it is old. A missing one is never zero.',
  },
  balance: {
    is: 'What lies in each place: trading, wallet, Spending, protected, ideas.',
    places: [`${NEXT}/live/money/have.ts#haveOf`, `${NEXT}/live/money/reads.ts`, 'crates/svc-ledger'],
    never: 'One dollar stands in one place. A place that can’t be read makes the total unknown.',
  },
  spendable: {
    is: 'What can be paid with now, without an open trade paying for it.',
    places: [
      'packages/spendable/src/pockets.ts#spendable',
      'packages/spendable/src/leave.ts#mayLeave',
      `${NEXT}/live/spend/index.ts#createSpend`,
      'crates/svc-bank/src/cards/room.rs#of_card',
      'crates/svc-bank/src/cards/reads.rs#spendable',
      'crates/svc-bank/src/cards/controls.rs#capacity',
    ],
    never: 'A card reaches what somebody put there to spend, never trading.',
  },
  transfer: {
    is: 'Money that left one place and hasn’t been seen in the other.',
    places: [`${NEXT}/live/moves/sending/book.ts#bookOf`, `${NEXT}/live/moves/sending/own.ts#books`, `${NEXT}/live/money/moves.ts`],
    never: 'It belongs to the account that sent it, also after another one opens.',
  },
  permission: {
    is: 'What the wallet allowed: trading, our fee, a program, somebody who trades for them.',
    places: [`${NEXT}/live/access.ts#createAccess`, 'services/svc-trade/src/venue/request-signer.ts'],
    never: 'Selecting, allowing and confirming are three separate acts.',
  },
  account: {
    is: 'Who is signed in, whose account is looked at, and what is locked.',
    places: [
      `${NEXT}/live/services.ts#userId`,
      `${NEXT}/live/services.ts#owner`,
      `${NEXT}/ui/account-scope.ts`,
      'services/svc-identity/src',
    ],
    never: 'After it changes, nothing of the one before can be seen or sent.',
  },
  rule: {
    is: 'A limit the person set for themselves: day loss, pause, count, size.',
    places: [
      `${NEXT}/live/rest/rules.ts#createRules`,
      `${NEXT}/live/rest/met.ts`,
      'packages/contracts/src/trade-limit-procedures.ts',
      'services/svc-trade/src/venue/user-venue-door.ts#dailyLossAdmits',
      'services/svc-trade/src/venue/cool-down.ts#CoolDownGuard',
      'services/svc-trade/src/venue/own-rule-watch.ts#OwnRuleWatch',
    ],
    never: 'It never keeps somebody from getting out of a trade.',
  },
  result: {
    is: 'What was made or lost, with fees and funding, and the trades behind it.',
    places: [`${NEXT}/live/money/activity.ts#resultsOf`, `${NEXT}/live/deal/index.ts#createDeal`, `${NEXT}/live/money/months.ts`],
    never: 'Each cost counts once. A part that is missing is named.',
  },
  setup: {
    is: 'What the person arranged: desks, watchlist, scans, own words, keys, colours.',
    places: [
      `${NEXT}/live/kept.ts#keeper`,
      `${NEXT}/live/setup/index.ts#createSetup`,
      `${NEXT}/live/lists.ts#createLists`,
      `${NEXT}/ui/desk/boxes/store.ts#Store`,
      `${NEXT}/ui/desk/parts/scans.ts#settled`,
      'services/svc-identity/src/preferences/preferences.ts',
    ],
    never: 'It never holds an approval, an order that can be sent, or a secret.',
  },
  alert: {
    is: 'What our service watches for the person while the app is closed.',
    places: [
      `${NEXT}/live/alerts.ts#createAlerts`,
      'services/svc-notify/src/alerts/service.ts#evaluateMarket',
      'packages/contracts/src/notify-call-schemas.ts#SOURCED_ALERT_KINDS',
    ],
    never: 'It never protects a trade, and says when nobody could look.',
  },
  message: {
    is: 'What reached the person, where, and what a press on it opens.',
    places: ['services/svc-notify/src/notify-service.ts', `${NEXT}/live/you/telling-words.ts#tellingOf`, `${NEXT}/live/you/inbox.ts`],
  },
  idea: {
    is: 'A rule that is tested, or trades by itself with money of its own.',
    places: [
      `${NEXT}/live/alone/index.ts#createAlone`,
      `${NEXT}/live/lab/index.ts#createLab`,
      'packages/strategy-lab-contract/src/format.ts',
    ],
    never: 'What is run is exactly what was confirmed.',
  },
} as const satisfies Record<string, State>;

const LIGHT = [
  'apps/customer/deployment/first-files.json',
  'what a page downloads before it stands may not grow: fetch the new part late',
] as const;

const LOOKING = [
  `${NEXT}/live/copy/look-only.ts`,
  'while somebody looks at a public account, no press pays or trades: it would use their own account off somebody else’s line',
] as const;

const waysIn = {
  order: {
    is: 'What sends, stops or limits an order',
    with: ['order', 'rule'],
    touches: [
      [
        'services/svc-trade/src/venue/user-venue-door.ts',
        'asked when it is prepared and again at the first send, so no screen and no key gets past it',
      ],
      ['services/svc-trade/src/venue/own-rule-watch.ts', 'what already waits at the exchange, with the app closed: entries go, exits stay'],
      [`${NEXT}/live/orders/turn.ts#planFlip`, 'one press that closes and opens: the close can change what the second half may do'],
      LOOKING,
    ],
    found: ['door.prepare(', 'every way an order leaves through our service, agents and conversions too'],
  },
  money: {
    is: 'Money that moves or is spent',
    with: ['transfer', 'balance', 'spendable'],
    touches: [
      [
        `${NEXT}/live/moves/sending/own.ts#books`,
        'another account opened in between: what was read or begun for the one before never goes out',
      ],
      [`${NEXT}/live/moves/sending/book.ts#bookOf`, 'an answer that never came: it is looked up, never sent a second time'],
      ['packages/spendable/src/leave.ts#mayLeave', 'what open trades need stays, asked with the newest reading'],
      [`${NEXT}/live/money/ways.ts#waysOf`, 'the network’s fee, the least amount and how long it takes'],
      ['packages/contracts/src', 'a new reason for a no gets its code here, and its words with the way out on laptop and phone'],
      [`${NEXT}/live/money/activity.ts#rowsOf`, 'Activity shows it once, for the one who pays and the one who gets it'],
      [`${NEXT}/ui/phone/room-activity.tsx`, 'the same line on the phone'],
      ['services/svc-notify/src/events.ts', 'whoever receives it is told'],
      [`${NEXT}/base/command/typed.ts#moneyLine`, 'the same thing typed or said in Search'],
      [`${NEXT}/ui/pay/glass.tsx`, 'laptop and phone share one engine and one form, so a change on one holds on the other'],
      [`${NEXT}/ui/pay/phone.tsx`, 'its twin on the phone'],
      LOOKING,
    ],
  },
  panel: {
    is: 'A new box on the desk',
    touches: [
      `${NEXT}/ui/desk/boxes/kinds.ts#KINDS`,
      `${NEXT}/ui/desk/boxes/kinds.ts#LISTS`,
      `${NEXT}/ui/desk/boxes/why.ts#WHY`,
      `${NEXT}/ui/desk/parts/Views.tsx`,
      `${NEXT}/ui/desk/parts/index.ts#parts`,
      `${NEXT}/ui/desk/boxes/say.ts#ALSO`,
      `${NEXT}/ui/desk/boxes/say.ts#NEWER`,
      `${NEXT}/ui/desk/boxes/desks.ts`,
      `${NEXT}/ui/desk/boxes/BoxMenu.tsx`,
      `${NEXT}/ui/desk/boxes/store.ts#Store`,
      `${NEXT}/ui/desk/parts/steady.ts`,
      `${NEXT}/frame/words.ts`,
      `${NEXT}/laws-press.test.tsx`,
      `${NEXT}/laws-source.test.ts`,
      LIGHT,
    ],
  },
  room: {
    is: 'A new page with an address',
    touches: [
      `${NEXT}/base/house.ts#PLACES`,
      `${NEXT}/places.ts#PATHS`,
      `${NEXT}/live/rooms/index.ts#ROOMS`,
      `${NEXT}/ui/room-command.ts#createRoomCommand`,
      `${NEXT}/ui/desk/Commands.tsx#ROOMS`,
      'apps/customer/src/app/next-paths.ts',
      `${NEXT}/laws-press.test.tsx`,
      LIGHT,
    ],
  },
  action: {
    is: 'Something new that a person can do',
    touches: [
      `${NEXT}/plug.ts#Draft`,
      `${NEXT}/live/orders/engine.ts`,
      `${NEXT}/live/orders/rules.ts`,
      `${NEXT}/ui/desk/Review.tsx`,
      `${NEXT}/ui/desk/parts/Ticket.tsx`,
      `${NEXT}/ui/glass/stage-ask.ts`,
      `${NEXT}/ui/phone/forms.tsx`,
      `${NEXT}/ui/phone/sure.tsx`,
      `${NEXT}/base/command/deeds.ts`,
      `${NEXT}/base/command/words.ts#describe`,
      `${NEXT}/live/say/spoken.ts`,
    ],
  },
  alert: {
    is: 'A new thing to be told about',
    touches: [
      'packages/contracts/src/notify-call-schemas.ts#SOURCED_ALERT_KINDS',
      'packages/contracts/src/notify-notify-procedures.ts#NOTIFY_CREATE_ALERT',
      'services/svc-notify/src/alerts/service.ts#assertListed',
      'services/svc-notify/src/alerts/service.ts#quoteRoute',
      'services/svc-notify/src/alerts/evaluate.ts',
      'services/svc-notify/src/alerts/venue-http-mark.ts',
      'packages/i18n/src/catalog.ts',
      'apps/customer/src/features/notifications/screen/notify-api.ts',
      `${NEXT}/live/alerts.ts#isAlert`,
      `${NEXT}/plug/markets.ts#AlertAsk`,
      `${NEXT}/ui/phone/forms.tsx#AlertForm`,
      `${NEXT}/base/command/deeds.ts`,
      `${NEXT}/ui/glass/stage-ask.ts`,
    ],
  },
  key: {
    is: 'A new key on the desk',
    touches: [`${NEXT}/ui/desk/shortcuts.ts#defaults`, `${NEXT}/ui/desk/DeskKeys.tsx`, `${NEXT}/base/keys.ts`],
  },
} as const satisfies Record<string, WayIn>;

export type StateName = keyof typeof states;
export const STATES: Readonly<Record<StateName, State>> = states;
export const WAYS_IN: Readonly<Record<keyof typeof waysIn, WayIn>> = waysIn;
