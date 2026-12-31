/**
 * What the service says of an order in a sentence of its own. None of that may get lost: somebody who thinks that a stop protects them has to read that
 * it sells nothing. It is said again here in words for somebody who never used a wallet, and one that nobody here knows is shown as it came.
 */
import type { DeskView, OrderView, PlanView, WalletView } from '@intafaced/onchain-desk-contract';
import { dateWords, timeWords } from '../../base/locale';
import { add, compare, dec, str, sub, ZERO } from '../../../data/decimal';
import type { WalletOrder } from '../../plug/from-wallet';

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

type Said = Pick<WalletOrder, 'stuck' | 'words'>;
export const COUNTING = 'It traded. What came back for it is still being counted.';
const NOTHING: Said = { words: null };
const other = (words: string): Said => ({ stuck: { is: 'other' }, words });
const less = (a: string, b: string): boolean => compare(dec(a) ?? ZERO, dec(b) ?? ZERO) < 0;
/** The app's own name for a coin, wherever the service's sentence names it. */
const tidy = (note: string): string => note.replace(/\bWETH\b/g, 'ETH');

const grouped = (amount: string): string => {
  const [whole = '', part] = amount.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (part ? `.${part}` : '');
};

/** All that the service says of it. What else is in the way of that order comes behind it. */
const OLD = /^There is no price now that is new enough[^.]*\.(?: It works again by itself[^.]*\.)?\s*/;
const TOO_OLD = 'The price it goes by is too old right now, so it sells nothing, however far the market falls.';
/** Its times stand in it as the service writes them. */
const FRESH = /^This stop works again\. (.+) there was no price new enough/;
const TIMES = /(\d\S+ \S+) UTC to (\S+ \S+) UTC/g;
/** A minute of the service, by the clock of whoever reads it. */
const minute = (said: string): { day: string; time: string } => {
  const when = Date.parse(`${said.replace(' ', 'T')}Z`);
  return {
    day: dateWords(when, { weekday: 'short', day: 'numeric', month: 'short' }),
    time: timeWords(when, { hour: '2-digit', minute: '2-digit' }),
  };
};
const between = (note: string): string | null =>
  FRESH.exec(note)?.[1]?.replace(TIMES, (_, from: string, to: string) => {
    const [a, b] = [minute(from), minute(to)];
    return `${a.day}, ${a.time} to ${a.day === b.day ? b.time : `${b.day}, ${b.time}`}`;
  }) ?? null;

/** By how each begins. `null`: a state, a figure or another line of the page says it already. */
const PLAN: readonly (readonly [RegExp, Said | null])[] = [
  [/^It traded, but not in a final block/, null],
  [/^We cannot tell yet whether it traded/, null],
  [
    /^It was stopped, as far as we have read/,
    { words: 'It was stopped, as far as the network has been read. This page looks again once all of it was.' },
  ],
  [
    /^You stopped it, but not in a final block/,
    { words: 'You stopped it. For about a quarter of an hour the network can still take that back.' },
  ],
  [
    /^You cancelled (it|an order of it) on the chain/,
    other(
      'It was called off in the network, but not all of it: money may still be taken from your wallet for it. Stop it here, and that is over too.',
    ),
  ],
  [
    /^Your order account no longer lets CoW take the money/,
    other('Its money can’t be taken any more, so it trades nothing. Stop it, and set it again if you still want it.'),
  ],
  [
    /^The money that was fetched for this order is no longer there/,
    other('The money that was put aside for it is gone, or not all of it is there, so it can’t trade. Stop it, and set it again.'),
  ],
  [
    /^CoW fetches no more money for this order/,
    other('No more money is taken from your wallet for it. Only what was put aside already can still trade. Stop it to end that too.'),
  ],
  [
    /^CoW Protocol may take .* and your running orders need .*The last parts cannot trade/,
    { words: 'Your permission isn’t enough for all that waits: what comes last won’t trade. Allow the rest again, or stop one of them.' },
  ],
];
/** Of a stop its state says it. A repeated one still goes on then, as far as its state says. */
const LAST_TRADED =
  'All its times are over. For about a quarter of an hour the network can still take a trade back, and then it goes on. You can still stop it for good.';
/** The money and the permission are read from the figures themselves: they hold whatever the sentence says. */
const lacks = (holds: string, allows: string, needs: string): Said | null =>
  less(holds, needs)
    ? { stuck: { is: 'money', has: holds, needs }, words: null }
    : less(allows, needs)
      ? { stuck: { is: 'permission', has: allows, needs }, words: null }
      : null;

/** What is in the way of it beside an old price. Only where that is nothing does the next price bring it back. */
function besidesPrice(p: PlanView, v: WalletView | null): Said | null {
  const rest = ofPlanNote({ ...p, note: p.note?.replace(OLD, '') || null }, v);
  return rest.stuck || rest.words ? rest : null;
}
export function ofPlanNote(p: PlanView, v: WalletView | null): Said {
  if (p.state === 'settling' && p.kind === 'repeat') return { words: LAST_TRADED };
  if (p.note !== null && OLD.test(p.note)) {
    const rest = besidesPrice(p, v);
    if (!rest) return { stuck: { is: 'other' }, words: `${TOO_OLD} It works again by itself as soon as a new price comes.` };
    return { stuck: { is: 'other' }, ...rest, words: `${TOO_OLD} A new price alone doesn’t change that. ${rest.words ?? ''}`.trimEnd() };
  }
  const known = p.note === null ? undefined : PLAN.find(([begins]) => begins.test(p.note!));
  if (known) return known[1] ?? NOTHING;
  const was = p.note === null ? null : between(p.note);
  if (was) return { words: `It works again. ${was} there was no price new enough to go by, and it could not sell.` };
  const next = p.state === 'active' ? p.parts.find((x) => x.state === 'open' || x.state === 'upcoming') : undefined,
    b = v?.balances.find((x) => same(x.token, p.sellToken));
  // Money that was put aside for it already doesn't have to be in the wallet.
  const lack = next && !next.funded && b ? lacks(b.wallet, b.allowedForPlans, p.sellPerPart) : null;
  return lack ?? (p.note === null ? NOTHING : { words: tidy(p.note) });
}

/** Why an order was turned down, by the word that comes back for it. What isn't here is shown as it came. */
const TURNED_DOWN: Readonly<Record<string, string>> = {
  InsufficientValidTo: 'its time was nearly over',
  UnsupportedToken: 'they don’t trade this coin',
};
const FROZEN = /^You froze your account/;
export function ofOrderNote(o: OrderView, v: WalletView | null): Said {
  switch (o.state) {
    case 'stored':
    case 'open': {
      const b = v?.balances.find((x) => same(x.token, o.sellToken)),
        // One that trades at once is over in minutes, and its money may be on its way out this very moment.
        lack = b && o.kind === 'limit' ? lacks(b.wallet, b.allowedForOrders, o.sellAmount) : null;
      if (lack) return lack;
      if (o.note === null) return NOTHING;
      if (o.state === 'stored' && FROZEN.test(o.note))
        return {
          words: 'You froze everything, so we hand it to nobody. If it got out before that, it can still trade. You can cancel it.',
        };
      return o.state === 'stored'
        ? {
            words:
              'It hasn’t been handed over to those who trade it yet. That is tried again by itself, and your money stays in your wallet.',
          }
        : { words: tidy(o.note) };
    }
    case 'filled':
      return o.fill ? NOTHING : { words: COUNTING };
    case 'refused': {
      const said = o.note === null ? null : tidy(o.note).replace(/^CoW refused it: /, ''),
        known = said === null ? undefined : TURNED_DOWN[/^\w+/.exec(said)?.[0] ?? ''],
        why = `Those who trade such orders turned it down${known ? `: ${known}` : said ? ` (“${said}”)` : ''}`;
      return {
        words: o.mayStillTrade
          ? `${why}. But they have your signature, so it could still trade until its time is over. Until then its money counts as needed. Make certain that it can’t trade, and that ends too.`
          : 'settled' in o && o.settled === false
            ? `${why}. Its time is over, and in about a quarter of an hour it is certain that it didn’t trade.`
            : `${why}. It didn’t trade, and your money never left your wallet.`,
      };
    }
    case 'cancelling':
      return { words: o.note?.startsWith('It may be trading') ? 'It may be trading at this moment. Only the network can tell.' : null };
    default:
      return NOTHING;
  }
}

/** What belongs to no single order. The one about being away stands in `late`. */
export function notesOf(desk: DeskView, v: WalletView): string[] {
  const sold = /^([\d.]+) (\w+) were sold from your order account by an order we cannot name\. Transaction (0x[0-9a-f]+)/i,
    // What can come home has a line of its own. The rest lies there for an order.
    used = v.balances
      .map((b) => ({ ...b, account: b.home === 'free' ? str(sub(dec(b.account) ?? ZERO, dec(b.free) ?? ZERO)) : b.account }))
      .filter((b) => b.home !== 'nothing' && less('0', b.account)),
    sellers = (token: string): number =>
      v.orders.filter((o) => same(o.sellToken, token) && (o.state === 'stored' || o.state === 'open' || o.mayStillTrade)).length +
      v.plans.filter((p) => same(p.sellToken, token) && p.state === 'active').length,
    named = (token: string, amount: string): string => {
      const symbol = desk.tokens.find((t) => same(t.address, token))?.symbol ?? '?';
      return symbol === 'USDC' ? `$${grouped(amount)}` : `${grouped(amount)} ${tidy(symbol)}`;
    },
    all = (b: WalletView['balances'][number]): string => str(add(dec(b.neededForOrders) ?? ZERO, dec(b.neededForPlans) ?? ZERO)),
    // One alone says itself what it lacks. By the figures: they hold also where more is allowed than all of them need.
    shared = v.balances.filter((b) => less(b.wallet, all(b)) && sellers(b.token) > 1);
  const waits = v.plans.filter((p) => p.kind === 'stop' && p.state === 'active'),
    // The prices are the market's. So if one stop has none to go by, no other one for the same two coins has.
    none = waits.filter((p) => p.note !== null && OLD.test(p.note)),
    old = waits.filter((p) => none.some((x) => same(x.sellToken, p.sellToken) && same(x.buyToken, p.buyToken))),
    // Of those, the ones that a new price is enough for. Whoever also lacks money or permission may not read that it ends by itself.
    back = old.filter((p) => !besidesPrice(p, v)).length,
    one = waits.length === 1,
    who = (n: number): string => (n < waits.length ? `${n} of your ${waits.length} stops` : one ? 'Your stop' : 'Your stops'),
    // They can go by the same price, and then one sentence is enough for all of them. One that lacks something else isn't among them.
    again = waits.map((p) => (p.note === null ? null : between(p.note))).filter((when) => when !== null);
  return [
    ...(old.length
      ? [
          `${who(old.length)} can’t sell right now: the price to go by is too old. ${
            back === old.length
              ? 'That ends by itself as soon as a new one comes.'
              : back
                ? `A new price brings back only ${back} of them. Open each one to see what else is in its way.`
                : `A new price alone doesn’t change that. Open ${old.length === 1 ? 'it' : 'each one'} to see what else is in its way.`
          }`,
        ]
      : []),
    ...[...new Set(again)].map((when) => {
      const n = again.filter((x) => x === when).length;
      return `${who(n)} ${n === 1 ? 'works' : 'work'} again. ${when} there was no price new enough to go by, and ${n === 1 ? 'it' : 'they'} could not sell.`;
    }),
    ...v.notes.flatMap((note) => {
      const [, amount, symbol, tx] = sold.exec(note) ?? [];
      if (amount)
        return [
          `${amount} ${tidy(symbol!)} of the money that was put aside for your orders was sold by an order that isn’t one of these. Its transaction is ${tx}.`,
        ];
      if (note.startsWith('Your order account has more orders'))
        return ['Your wallet has more orders than fit here. Taking every permission away ends those too.'];
      return v.late ? [] : [tidy(note)];
    }),
    ...(v.elsewhere.length
      ? [
          `Another app set ${v.elsewhere.length === 1 ? 'an order' : `${v.elsewhere.length} orders`} that can use the money put aside for yours. Nobody here knows what ${v.elsewhere.length === 1 ? 'it does' : 'they do'}.`,
        ]
      : []),
    ...shared.map(
      (b) =>
        `What waits needs ${named(b.token, all(b))} together, and your wallet holds ${named(b.token, b.wallet)}. Whichever trades first takes it, and what comes in later goes to the others.`,
    ),
    ...used.map(
      (b) =>
        `${named(b.token, b.account)} is put aside for ${b.home === 'other_app' ? 'an order of another app' : 'an order that still runs'}, and isn’t counted in what your wallet holds.`,
    ),
  ];
}
