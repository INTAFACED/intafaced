/** Moving money between trading and the wallet, joined to today's services: the same doors, checks and signatures as today's page. */
import { has, type Answer, derive, live, perKey } from '../../store';
import { compare, dec, sub, ZERO } from '../../../../data/decimal';
import { confirmWithStepUp } from '../../../../features/account/plain';
import { createVenueAccountApi, createVenueWalletApi, depositCoin, nativeCurrency } from '../../../../features/protocol/plain';
import { walletHides } from '../../../../features/protocol/wallet/wallet-networks';
import { venueApi, type Acting, type VenueUp } from '../../../../features/trade/plain';
import { reloadAllVenueReads } from '../../../../features/trade/venue/venue-reads';
import type { Live } from '../../../plug';
import * as account from '../../account';
import { places } from '../../money';
import { depositRoute, wallet } from '../../money/reads';
import { api, owner, venueStatus, walletNow } from '../../services';
import { bookOf, type Book, type Entry } from './book';
import { nodeFor, pay } from './pay';
import { rowOf, type Row } from './rows';
import { createSending, gone, networkOf, outFacts, type Why } from './send';
import type { InFacts, OutFacts } from './ways';

const TERMS_MS = 60_000;
/** The same read, under the same name, as the one the account's own figures use. */
const terms = perKey((asset) =>
  account.own(
    (one) => `next-withdrawal-terms:${one}:${asset}`,
    (_from, one, signal) => createVenueAccountApi(api.read()).withdrawalTerms(one, asset, signal),
    TERMS_MS,
  ),
);
const books = perKey((address): Book => bookOf(address));
const written = perKey((address) => ({
  read: () => books(address).read(),
  watch: (onChange: () => void) => books(address).watch(onChange),
}));
const mine = derive((get): readonly Entry[] | null => {
  const { address } = get(owner);
  return address === null ? [] : get(written(address));
});

const READING: Why = { why: 'Still being read. One moment.' };
const why = (one: Answer<unknown>): Why => ('why' in one ? { why: one.why } : READING);
const hides = (chainId: number): boolean => walletHides(walletNow.read().connected?.info.rdns, chainId);
const UNKEPT: Why = { why: 'This browser can’t show what it sent before, so nothing can leave from here.' };

const outNow = derive((get): OutFacts | Why => {
  const [now, rows, { up }] = [account.summary(get), get(mine), get(venueStatus)];
  if (!has(now)) return why(now);
  if (rows === null) return UNKEPT;
  const [cost, list] = [terms(now.value.asset)(get), account.withdrawals(get)];
  if (!has(cost)) return why(cost);
  if (!has(list)) return why(list);
  get(walletNow);
  const waits = gone('withdraw', rows, list.value, Date.now());
  const facts = outFacts(now.value, cost.value, { waits, exchange: up?.venue.displayName ?? 'The exchange', hides });
  return facts ?? { why: 'The exchange doesn’t say how much may leave, so nothing can leave right now.' };
});
const inNow = derive((get): InFacts | Why => {
  const [to, rows, { up }] = [depositRoute(get), get(mine), get(venueStatus)];
  if (!has(to)) return why(to);
  if (rows === null) return UNKEPT;
  const route = to.value;
  if (!route) return { why: 'The exchange takes no money from a wallet right now.' };
  const [coin, network] = [depositCoin(route), networkOf(route)];
  const on = wallet(get).find((one) => one.chainId === route.chainId);
  if (!on) return READING;
  if (!has(on.coins)) return 'why' in on.coins ? { why: `Your wallet can’t be read on ${network}. Switch it to ${network}.` } : READING;
  const gas = nativeCurrency(route.chainId)?.symbol ?? on.gas ?? 'coin';
  if (on.unread.includes(coin) || on.unread.includes(gas)) return { why: 'Your wallet couldn’t be read. Try again in a moment.' };
  const holds = (asset: string) =>
    dec(
      (on.coins as { value: readonly { asset: string; amount: string; sure: boolean }[] }).value.find(
        (one) => one.asset === asset && one.sure,
      )?.amount,
    ) ?? ZERO;
  return {
    coin,
    exchange: up?.venue.displayName ?? 'The exchange',
    route,
    network,
    may: sub(holds(coin), gone('deposit', rows, [], Date.now())),
    gas: { coin: gas, has: holds(gas) },
  };
});

export interface SendingJoins {
  readonly acting: () => Acting;
  readonly status: () => VenueUp | null;
  /** Reads what a screen rests on for as long as somebody keeps asking for it. */
  readonly whileAsked: <T>(store: { read(): T; watch(onChange: () => void): () => void }) => () => T;
}

/** The moves this browser wrote down, the open ones first. Those the exchange lists too are told with what it says. */
const rows: Live<readonly Row[]> = live(account.whose, (get): Answer<readonly Row[]> => {
  const now = get(mine);
  if (now === null) return { missing: 'unread', why: UNKEPT.why };
  if (now.length === 0) return { value: [], at: Date.now() };
  const [out, into] = [account.withdrawals(get), account.deposits(get)];
  const value = now.map((one) =>
    rowOf(
      one,
      {
        out: has(out) && one.nonce !== null ? out.value.find((each) => each.nonce === one.nonce) : undefined,
        in: has(into) && one.tx !== null ? into.value.find((each) => each.txHash.toLowerCase() === one.tx) : undefined,
      },
      Date.now(),
    ),
  );
  value.sort(
    ({ move: a }, { move: b }) =>
      Number(a.endedAt !== null) - Number(b.endedAt !== null) || compare(BigInt(b.startedAt), BigInt(a.startedAt)),
  );
  return { value, at: Date.now() };
});

export function joinSending({ acting, status, whileAsked }: SendingJoins) {
  const { start, preview, review, send, reply } = createSending({
    api: () => api.read(),
    acting,
    status,
    summary: (...asked) => venueApi(api.read()).accountSummary(...asked),
    account: () => createVenueAccountApi(api.read()),
    allowed: (address, action) => createVenueWalletApi(api.read()).authorize(address, action),
    confirm: confirmWithStepUp,
    node: nodeFor,
    pay,
    hides,
    glance: {
      out: whileAsked(outNow),
      in: whileAsked(inNow),
      places: whileAsked(
        derive((get) => {
          const now = get(places);
          return 'value' in now ? now.value : null;
        }),
      ),
    },
    moved: reloadAllVenueReads,
    book: (address) => books(address.toLowerCase()),
  });
  return { money: { preview, review, send, reply }, rows, start };
}
