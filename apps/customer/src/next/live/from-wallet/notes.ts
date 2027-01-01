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
export const COUNTING = 'Filled. We are still reading the amount received.';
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
const TOO_OLD = 'Its price feed is out of date, so it sells nothing right now, however far the market falls.';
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
    { words: 'Cancelled, as far as we have read the network. This page updates once we have read all of it.' },
  ],
  [
    /^You stopped it, but not in a final block/,
    { words: 'Cancelled. The network can still reverse that for about 15 minutes.' },
  ],
  [
    /^You cancelled (it|an order of it) on the chain/,
    other(
      'Only partly cancelled on the network: it may still use money from your wallet. Cancel it here to end that too.',
    ),
  ],
  [
    /^Your order account no longer lets CoW take the money/,
    other('Its permission is gone, so it can’t fill. Cancel it and set it again if you still want it.'),
  ],
  [
    /^The money that was fetched for this order is no longer there/,
    other('Some or all of the money reserved for it is missing, so it can’t fill. Cancel it and set it again.'),
  ],
  [
    /^CoW fetches no more money for this order/,
    other('It uses no more money from your wallet. Only the amount already reserved can still fill. Cancel it to end that too.'),
  ],
  [
    /^CoW Protocol may take .* and your running orders need .*The last parts cannot trade/,
    { words: 'Your permission doesn’t cover all open orders: the last ones won’t fill. Approve the rest, or cancel one of them.' },
  ],
];
/** Of a stop its state says it. A repeated one still goes on then, as far as its state says. */
const LAST_TRADED =
  'All its orders are done. The network can still reverse a fill for about 15 minutes, and then it continues. You can still cancel it for good.';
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
    if (!rest) return { stuck: { is: 'other' }, words: `${TOO_OLD} It resumes as soon as a new price arrives.` };
    return { stuck: { is: 'other' }, ...rest, words: `${TOO_OLD} A new price alone won’t fix that. ${rest.words ?? ''}`.trimEnd() };
  }
  const known = p.note === null ? undefined : PLAN.find(([begins]) => begins.test(p.note!));
  if (known) return known[1] ?? NOTHING;
  const was = p.note === null ? null : between(p.note);
  if (was) return { words: `Active again. ${was} its price feed was out of date and it could not sell.` };
  const next = p.state === 'active' ? p.parts.find((x) => x.state === 'open' || x.state === 'upcoming') : undefined,
    b = v?.balances.find((x) => same(x.token, p.sellToken));
  // Money that was put aside for it already doesn't have to be in the wallet.
  const lack = next && !next.funded && b ? lacks(b.wallet, b.allowedForPlans, p.sellPerPart) : null;
  return lack ?? (p.note === null ? NOTHING : { words: tidy(p.note) });
}

/** Why an order was turned down, by the word that comes back for it. What isn't here is shown as it came. */
const TURNED_DOWN: Readonly<Record<string, string>> = {
  InsufficientValidTo: 'it was about to expire',
  UnsupportedToken: 'this coin isn’t supported',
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
          words: 'Your account is frozen, so we don’t pass it on. If it was sent before that, it can still fill. You can cancel it.',
        };
      return o.state === 'stored'
        ? {
            words:
              'Not sent to the order book yet. We keep retrying, and your money stays in your wallet.',
          }
        : { words: tidy(o.note) };
    }
    case 'filled':
      return o.fill ? NOTHING : { words: COUNTING };
    case 'refused': {
      const said = o.note === null ? null : tidy(o.note).replace(/^CoW refused it: /, ''),
        known = said === null ? undefined : TURNED_DOWN[/^\w+/.exec(said)?.[0] ?? ''],
        why = `The order book rejected it${known ? `: ${known}` : said ? ` (“${said}”)` : ''}`;
      return {
        words: o.mayStillTrade
          ? `${why}. It has your signature, so it could still fill until it expires. Until then its amount stays reserved. Cancel it on the network to end that.`
          : 'settled' in o && o.settled === false
            ? `${why}. It expired. In about 15 minutes it is certain that it didn’t fill.`
            : `${why}. Not filled. Your money never left your wallet.`,
      };
    }
    case 'cancelling':
      return { words: o.note?.startsWith('It may be trading') ? 'It may be filling right now. Only the network can tell.' : null };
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
          `${who(old.length)} can’t sell right now: the price feed is out of date. ${
            back === old.length
              ? 'That ends as soon as a new price arrives.'
              : back
                ? `A new price fixes only ${back} of them. Open each one to see what else blocks it.`
                : `A new price alone won’t fix that. Open ${old.length === 1 ? 'it' : 'each one'} to see what else blocks it.`
          }`,
        ]
      : []),
    ...[...new Set(again)].map((when) => {
      const n = again.filter((x) => x === when).length;
      return `${who(n)} ${n === 1 ? 'is' : 'are'} active again. ${when} the price feed was out of date and ${n === 1 ? 'it' : 'they'} could not sell.`;
    }),
    ...v.notes.flatMap((note) => {
      const [, amount, symbol, tx] = sold.exec(note) ?? [];
      if (amount)
        return [
          `${amount} ${tidy(symbol!)} reserved for your orders was sold by an order not listed here. Transaction: ${tx}.`,
        ];
      if (note.startsWith('Your order account has more orders'))
        return ['Your wallet has more orders than this list shows. Revoking every permission ends those too.'];
      return v.late ? [] : [tidy(note)];
    }),
    ...(v.elsewhere.length
      ? [
          `Another app set ${v.elsewhere.length === 1 ? 'an order' : `${v.elsewhere.length} orders`} that can use the money reserved for yours. We can’t tell what ${v.elsewhere.length === 1 ? 'it does' : 'they do'}.`,
        ]
      : []),
    ...shared.map(
      (b) =>
        `Your open orders need ${named(b.token, all(b))} in total. Your wallet holds ${named(b.token, b.wallet)}. The first to fill uses it. Later deposits go to the others.`,
    ),
    ...used.map(
      (b) =>
        `${named(b.token, b.account)} is reserved for ${b.home === 'other_app' ? 'another app’s order' : 'an active order'} and isn’t counted in your wallet balance.`,
    ),
  ];
}
