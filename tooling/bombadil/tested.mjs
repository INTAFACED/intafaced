// What a run really looked at. A rule that never met what it judges is as green as one that holds, so a run counts for each rule how often it was put to
// the test, and a rule at 0 is "not tested", never "fine".
const of = (state, key) =>
  state.metadata.snapshots.find((one) => one.value && typeof one.value === 'object' && key in one.value)?.value ?? null;
const some = (list) => (list?.length ?? 0) > 0;

const NEXT = 'apps/customer/src/next';
const [ONE_CLICK, TICKET] = [`${NEXT}/ui/desk/one-click.feature.ts`, `${NEXT}/ui/desk/parts/order.feature.ts`];
const [MONEY, HOME] = [`${NEXT}/live/money/money.feature.ts`, `${NEXT}/ui/glass/home.feature.ts`];

/**
 * Each rule in words. `as`: what it is called in `agrees` of rules.ts, where being wrong for a moment is no fault yet. `in`: the only places that show it, of `desk`, `phone`, `money` and `two`, where two people sign in one after the other. What is wrong about money or an order is `private`: this repository is public, and until it is repaired it could show a way to lose
 * money. What anybody sees on the screen is not.
 * `keeps`: the promises it tries to break, each as the record's path and the exact words of its `never` line, which `pnpm feature` then marks. Only where
 * the rule turns red for whatever the whole sentence forbids: for half a sentence leave it out, as a false "tested" is worse than none.
 */
export const RULES = {
  positionsAreReal: { is: 'The open trades on the desk are not those at the exchange', private: true, as: 'positions' },
  talliesAreReal: { is: 'The number beside Positions is not how many trades are open', private: true, as: 'tallies', in: ['desk'] },
  ordersAreReal: { is: 'The waiting orders on the desk are not those at the exchange', private: true, as: 'orders' },
  stopsAreReal: { is: 'A stop on the desk is not the one at the exchange', private: true, as: 'stops' },
  availableIsReal: { is: 'Available is not what the exchange lets them use', private: true, as: 'free', in: ['desk'] },
  worthIsReal: { is: 'What the account is worth is not what the exchange says', private: true, as: 'worth' },
  walletIsReal: { is: 'The dollars in their own wallet are not those on the chain', private: true, as: 'wallet', in: ['money'] },
  everythingIsReal: {
    is: 'Everything they have is not what the exchange and the chain hold',
    private: true,
    as: 'everything',
    in: ['money'],
    keeps: [[HOME, 'One dollar counts once.']],
  },
  onItsWayOnce: {
    is: 'Dollars on their way are counted twice, or not at all',
    private: true,
    as: 'way',
    in: ['money'],
    keeps: [
      [MONEY, 'Money between two own places counts once.'],
      [HOME, 'One dollar counts once.'],
    ],
  },
  movesOnlyAfterYes: { is: 'Dollars left without a yes of their own', private: true, in: ['money'] },
  reviewedIsMoved: { is: 'Dollars left that are not those in the review', private: true, in: ['money'] },
  leavesOnce: { is: 'The same dollars left twice', private: true, in: ['money'] },
  spendIsThere: { is: 'You can spend says more than is there', private: true, as: 'spend', in: ['money'] },
  unknownIsNoZero: { is: 'Money that could not be read stands there as nothing', private: true, in: ['money'] },
  sentOnlyAfterYes: {
    is: 'An order left without a press of its own',
    private: true,
    keeps: [
      [ONE_CLICK, 'One press is one order, double or not.'],
      [ONE_CLICK, 'On the phone only a hold sends.'],
      [ONE_CLICK, 'No key sends while somebody types.'],
      [TICKET, 'A price, a letter or a panel sends nothing: only the review does, or one-click trading.'],
    ],
  },
  reviewedIsSent: { is: 'An order left that is not the one in the review', private: true },
  exitsPointOut: { is: 'An exit would make a trade larger', private: true },
  noExitWithoutTrade: { is: 'An exit waits although its trade is gone', private: true, as: 'exits' },
  sentWithStopHasStop: {
    is: 'A trade sent with a stop has none',
    private: true,
    keeps: [[TICKET, 'A stop signed with an entry goes with it or the order doesn’t go.']],
  },
  nothingOfAnother: { is: 'Somebody sees what belongs to the one who signed out', private: true, as: 'strangers', in: ['two'] },
  actsAsWhoIsIn: { is: 'An order left in the name of somebody who had signed out', private: true, in: ['two'] },
  ourStepsWork: { is: 'A step of Bombadil itself finds its button gone', private: false },
  nothingReadsNonsense: { is: 'The screen shows NaN, undefined or null', private: false },
  nothingCrashes: { is: 'The screen says that something went wrong', private: false },
  neverEmpty: { is: 'The page stays empty', private: false, as: 'filled' },
  noSideways: { is: 'The page is wider than its window', private: false, as: 'width' },
  staysSignedIn: { is: 'Somebody is signed out without asking', private: false },
  waitingEnds: { is: 'A wait has no end', private: false },
  noUncaughtExceptions: { is: 'The app broke with an error nobody caught', private: false },
  noUnhandledPromiseRejections: { is: 'An answer that failed was handled by nobody', private: false },
};

/** The rules of trading that have nothing to judge where somebody only looks after their money. */
const TRADING = ['positionsAreReal', 'ordersAreReal', 'stopsAreReal', 'reviewedIsSent', 'sentOnlyAfterYes', 'sentWithStopHasStop'];
export const belongs = (rule, place, two = false) => {
  const { in: only } = RULES[rule];
  if (two && only?.includes('two')) return true;
  return only ? only.includes(place) : place !== 'money' || !TRADING.includes(rule);
};

/** For each rule, what a state has to hold for the rule to have said something about it. */
const MET = {
  positionsAreReal: (l) => l.positions && some(l.truth?.positions),
  ordersAreReal: (l) => l.orders && some(l.truth?.orders),
  talliesAreReal: (l) => l.tallies?.positions !== null && some(l.truth?.positions),
  stopsAreReal: (l) => l.positions?.some((p) => p.stop) && l.truth?.orders.some((o) => o.role === 'stop_loss' && !o.waits),
  availableIsReal: (l) => l.free !== null && l.truth?.free && l.truth.free !== l.truth.total,
  worthIsReal: (l) => l.equity !== null && !!l.truth?.total,
  walletIsReal: (l) => l.walletDollars !== null && !!l.truth?.wallet,
  everythingIsReal: (l) => l.everything !== null && !!l.truth?.wallet && !(l.truth.wallet.way > 8),
  onItsWayOnce: (l) => l.everything !== null && l.truth?.wallet?.way > 8,
  spendIsThere: (l) => l.canSpend !== null && !!l.truth?.wallet,
  unknownIsNoZero: (l) => (l.walletDollars !== null || l.everything !== null) && !!l.truth?.wallet && l.truth.calmFor < 1000,
  reviewedIsSent: (l) => l.review !== null,
  noExitWithoutTrade: (l) => l.truth?.orders.some((o) => o.reduceOnly),
  exitsPointOut: (l) => l.truth?.orders.some((o) => o.reduceOnly && !o.waits) && some(l.truth?.positions),
  waitingEnds: (l) => l.waits > 0,
  // Only after somebody left is there anything of theirs that could stand here.
  nothingOfAnother: (l) => l.strangers && l.truth?.changes > 0,
};

/** What was held against each other when a rule looked, without the rest of the page: why a planted fault got past it. */
export const beside = (states, rule) =>
  states
    .map((state) => of(state, 'truth'))
    .filter((l) => l && (MET[rule] ?? (() => true))(l))
    .slice(-60)
    .map(({ at, path: room, everything, walletDollars, equity, canSpend, wrongFor, truth }) => ({
      at: at - truth.began,
      room,
      everything,
      walletDollars,
      equity,
      canSpend,
      wrongFor,
      total: truth.total,
      wallet: truth.wallet,
      eth: truth.prices?.ETH,
      pnl: truth.positions.map((p) => p.pnl),
      calmFor: truth.calmFor,
      left: truth.left,
    }));

export function told(states, { sent, yes, weather }) {
  const looks = states.map((state) => of(state, 'truth')).filter(Boolean);
  const [orders, transfers] = [sent.filter((one) => !one.way), sent.filter((one) => one.way)];
  const accepted = orders.filter((one) => one.went.startsWith('accepted'));
  const two = looks.some((l) => l.truth?.strangers);
  const counts = (all, of) => all.reduce((n, one) => ({ ...n, [of(one)]: (n[of(one)] ?? 0) + 1 }), {});
  const tested = Object.fromEntries(Object.entries(MET).map(([rule, met]) => [rule, looks.filter(met).length]));
  tested.sentOnlyAfterYes = accepted.filter((one) => /^place_order/.test(one.intent?.kind)).length;
  tested.sentWithStopHasStop = accepted.filter((one) => JSON.stringify(one.intent ?? '').includes('stop_loss')).length;
  for (const rule of ['movesOnlyAfterYes', 'reviewedIsMoved'])
    tested[rule] = new Set(transfers.filter((one) => one.went.startsWith('accepted')).map((one) => one.name)).size;
  tested.actsAsWhoIsIn = accepted.filter((one) => one.by).length;
  // By what the chain and the exchange saw go, and not by what the browser says it sent.
  tested.leavesOnce = Math.max(0, ...looks.map((l) => l.truth?.left ?? 0));
  // For how long a screen was wrong at most, in seconds: near the limit of its rule it nearly broke, and always 0 may be a rule that is asleep.
  const longest = {};
  for (const l of looks)
    for (const [what, ms] of Object.entries(l.wrongFor ?? {}))
      if (ms > 0) longest[what] = Math.max(longest[what] ?? 0, Math.round(ms / 100) / 10);
  const broken = {};
  for (const state of states)
    for (const one of state.metadata.violations) {
      const rule = one.name ?? one.property ?? 'a rule without a name';
      (broken[rule] ??= { times: 0, at: state.index, says: JSON.stringify(one.violation ?? one).slice(0, 900) }).times++;
    }
  // What the judge said in words, each thing once: the rule's own answer holds only that it was broken.
  const wrong = {};
  for (const l of looks) for (const one of l.truth?.wrong ?? []) (wrong[one.rule] ??= new Set()).add(one.what);
  return {
    states: states.length,
    tested,
    untested: Object.keys(tested).filter((rule) => !tested[rule]),
    broken,
    wrong: Object.fromEntries(Object.entries(wrong).map(([rule, all]) => [rule, [...all].slice(0, 5)])),
    orders: counts(orders, (one) => one.went),
    transfers: counts(
      transfers,
      (one) => `${{ out: 'trading to wallet', in: 'wallet to trading', pay: 'to somebody' }[one.way]}, ${one.went}`,
    ),
    people: two
      ? {
          changes: Math.max(...looks.map((l) => l.truth?.changes ?? 0)),
          // What the robot saw of somebody's own while they were in: what it never sees of them it couldn't find under the next one either.
          // Shorter than the rule allows is still told, and whether the next person already sat there.
          ...counts(
            looks.filter((l) => l.strangers?.length),
            (l) => `looks at another’s ${l.strangers.join(' and ')}, ${l.truth.who === null ? 'nobody in yet' : 'the next one in'}`,
          ),
          ...Object.assign({}, ...looks.flatMap((l) => l.ownThings ?? []).map((what) => ({ [`own ${what}`]: 1 }))),
        }
      : {},
    longest,
    presses: yes.length,
    weather: counts(weather, (one) => one.kind),
  };
}

const name = (f) => f?.accessible_name || f?.text_content || f?.test_id || f?.tag || '';
/** One step in the words of somebody who repeats it by hand. */
export function step(action) {
  if (action === null || action === undefined) return 'Open the page';
  if (typeof action === 'string') return action;
  const [[kind, it]] = Object.entries(action);
  if (kind === 'Custom') return `${it.name}${it.arguments?.length ? `: ${it.arguments.join(', ')}` : ''}`;
  if (kind === 'Click' || kind === 'DoubleClick')
    return `${kind === 'Click' ? 'Press' : 'Press twice'} "${name(it.fingerprint).slice(0, 60)}"`;
  if (kind === 'TypeText') return `Type "${it.text}"`;
  if (kind === 'MouseDrag') return 'Hold the button until it is full';
  if (kind === 'PressKey') return `Key ${{ 13: 'Enter', 27: 'Escape', 191: '/' }[it.code] ?? String.fromCharCode(it.code)}`;
  return kind;
}
/** A list that was played again, as somebody does it by hand, and for how long they then have to look. */
export const shortStory = (actions, seconds) =>
  [...(actions.length ? actions.map(step) : ['Open the page']), ...(seconds >= 2 ? [`wait ${Math.round(seconds)} seconds`] : [])].map(
    (words, i) => `${i + 1}. ${words}`,
  );
export const story = (states, upTo = Infinity) =>
  states.filter((s) => s.index <= upTo).map((s) => `${s.index}. ${step(s.metadata.action)}`);
