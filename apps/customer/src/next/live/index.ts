/**
 * INTAFACED's own services behind the plug: the screens' one contract, filled with what the services answer. Each question about
 * money has one answer, worked out in one place from the services' own figures. What isn't answered says so and is never empty or zero.
 */
import { reloadAllVenueReads } from '../../features/trade/venue/venue-reads';
import { venueApi } from '../../features/trade/venue-api';
import { watchSharedTrades } from '../../shared/shared-trade';
import type { Known, Live, MarketId, Plug, Refused, Who } from '../plug';
import { createAccess, type Allow } from './access';
import { cell } from './cell';
import * as account from './account';
import { standing, whatIf } from './act';
import { keeper } from './kept';
import * as market from './market';
import { createLasts, type Counted } from './lasts';
import { createOrders } from './orders/engine';
import { createRisk } from './risk';
import { createSay } from './say';
import { api, firstStep, owner, read, userId, venue, venueStatus, walletNow } from './services';
import { createShared } from './shared';
import { derive } from './store';
import { trades } from './trades';
import { connect, connected, sign, startWallet, suggested } from './wallet';

const never = <T>(why: string): Live<T> => {
  const said: Known<T> = { is: 'unknown', why };
  return { read: () => said, watch: () => () => undefined };
};

const access = createAccess(
  { userId: () => userId.read(), api: () => api.read(), watch: userId.watch },
  { address: connected, sign, watch: walletNow.watch },
);
const orders = createOrders({
  api: () => api.read(),
  venue: () => venueApi(api.read()),
  status: access.status,
  acting: access.acting,
  watchActing: walletNow.watch,
  moved: reloadAllVenueReads,
  standing,
  whole: account.whole,
  depth: market.depth,
  offer: (what) => offer(what),
  soFar: (one) => {
    const now = account.soFars.read();
    return 'value' in now ? (now.value.get(one) ?? null) : null;
  },
});

// ---------------------------------------------------------------- who, and the one step that comes next

/** What the wallet is asked right now, or what it answered last: every place that shows the step says the same. */
const step = cell<{ waiting: boolean; refused: string | null }>({ is: 'known', value: { waiting: false, refused: null }, at: 0 });
async function take(ask: () => Promise<Refused | null | void>): Promise<void> {
  const now = step.read();
  if ('value' in now && now.value.waiting) return;
  const put = (waiting: boolean, refused: string | null) => step.set({ is: 'known', value: { waiting, refused }, at: Date.now() });
  put(true, null);
  const answer = await ask().catch((): Refused => ({ refused: 'next.no_answer', words: 'Your wallet didn’t answer. Try again.' }));
  put(false, answer ? answer.words : null);
}
const ALLOWING: Readonly<Record<Allow, string>> = { trading: 'Allow trading', fee: 'Agree to the fee', stops: 'Allow stops' };
/** One permission as a button: the same words and the same press at the top of the page and in the ticket that asks for it. */
const offer = (what: Allow) => {
  const asked = step.read();
  const waiting = 'value' in asked && asked.value.waiting;
  return { words: waiting ? 'Waiting for your wallet' : ALLOWING[what], start: () => take(() => access.allow(what)) };
};
/** The next thing this person has to allow before an order can leave, asked for one at a time and once. */
const who: Live<Who> = derive((get): Known<Who> => {
  const now = get(account.who);
  if (!('value' in now) || now.value.as === 'visitor' || get(firstStep) === 'verify') return now;
  const { status, address } = get(walletNow);
  if (status !== 'connected') {
    if (status !== 'disconnected' || !suggested()) return now;
    return {
      ...now,
      value: {
        ...now.value,
        blocked: 'Your wallet is not open in this tab yet.',
        next: { words: 'Open your wallet', start: () => take(connect) },
      },
    };
  }
  const asked = get(step);
  const at = 'value' in asked ? asked.value : { waiting: false, refused: null };
  const allowed = get(access.now);
  const checking = { ...now, value: { ...now.value, blocked: 'Still checking that you can trade.' } };
  // what is known about another wallet, or about none, says nothing about this one
  if (!('value' in allowed) || allowed.value.wallet !== address?.toLowerCase()) return checking;
  const first = allowed.value.missing[0];
  if (!first) return allowed.value.unsure ? checking : now;
  return {
    ...now,
    value: {
      ...now.value,
      blocked: at.refused ?? first.words,
      next: offer(first.what),
    },
  };
});

// ---------------------------------------------------------------- the contract

const kept = keeper(userId);
const watchlist = kept<readonly MarketId[]>('watchlist', ['BTC-PERP', 'ETH-PERP', 'SOL-PERP']);
/** What the last trade sized by its risk could lose: the size of a typed line that names none. */
const lastRisk = kept<string | null>('last-risk', null);
const saying = createSay({
  markets: market.markets,
  quotes: market.quotes,
  account: account.account,
  positions: account.positions,
  orders: account.orders,
  holdings: account.holdings,
  watchlist,
  setting: (id) => orders.seen(id)?.leverage ?? null,
  lastRisk: () => {
    const now = lastRisk.read();
    return 'value' in now ? now.value : null;
  },
});
const risk = createRisk({ holds: orders.holds, preview: orders.preview, setting: (id) => orders.seen(id)?.leverage ?? null });
const counted = derive((get): Counted | null => {
  const { address } = get(owner);
  const [positions, openOrders] = [account.orNull(account.heldPositions(get)), account.orNull(account.openOrders(get))];
  const [markets, now] = [account.orNull(get(account.ownListing)), account.orNull(account.summary(get))];
  if (!address || !positions || !openOrders || !markets || !now?.crossAvailable?.known) return null;
  return { owner: address, positions, openOrders, markets, crossAvailable: now.crossAvailable.value };
});
const lasting = createLasts({
  venue: () => venue.read(),
  account: () => counted.read(),
  preview: orders.preview,
  setting: (id) => orders.seen(id)?.leverage ?? null,
});
const shared = createShared({
  step: firstStep,
  venue: () => venueApi(api.read()),
  venueId: derive((get) => get(venueStatus).up?.venue.id ?? null),
  owner,
  markets: (get) => get(account.ownListing),
  positions: account.heldPositions,
  best: market.best,
  read,
});
const LATER = 'Not read here yet.';

const plug: Plug = {
  /** The venue itself says when its balances and orders are play money. */
  get mode() {
    return access.status()?.venue.practice ? 'practice' : 'test';
  },
  who,
  markets: market.markets,
  quotes: market.quotes,
  quote: market.quote,
  book(id, group) {
    orders.front(id);
    return market.book(id, group);
  },
  prints: market.prints,
  candles: market.candles,
  account: account.account,
  worth: (range, of) => (of === 'everything' ? EVERYTHING : account.worth(range)),
  change: () => CHANGE,
  holdings: account.holdings,
  positions: account.positions,
  orders: account.orders,
  fills: account.fills,
  trades,
  past: account.past,
  events: account.events,
  dangers: risk.dangers,
  dangersWith: risk.dangersWith,
  leaving: risk.leaving,
  shared,
  holds: orders.holds,
  told: orders.told,
  watchlist,
  kept,
  preview(draft) {
    lasting.soon(draft);
    return orders.preview(draft);
  },
  lasts: lasting.lasts,
  whatIf: (prices, draft) => whatIf(prices, risk.after(draft)),
  say(text, here, how) {
    const said = saying(text, here, how);
    if (said.draft) lasting.soon(said.draft);
    return said;
  },
  review: (draft) => lasting.beside(draft, orders.review(draft)),
  send: (reviewed) =>
    orders.send(reviewed).then((answer) => {
      const { draft } = reviewed;
      if (answer.result === 'accepted' && draft.do === 'open' && draft.size.in === 'risk') lastRisk.set(draft.size.amount);
      return answer;
    }),
};
const EVERYTHING = never<never>(LATER);
const CHANGE = never<never>(LATER);

/** Opens the contract for whoever is signed in. `stop` ends everything it started. */
export function openPlug(): { plug: Plug; stop(): void } {
  // A link to somebody's trade leaves the address before anything else reads it.
  watchSharedTrades();
  const stops = [startWallet(), access.start(), orders.start()];
  return {
    plug,
    stop() {
      for (const stop of stops) stop();
    },
  };
}
