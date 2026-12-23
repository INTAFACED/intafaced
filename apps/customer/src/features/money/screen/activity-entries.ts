import { coinName } from '@intafaced/contracts/coin-name';
import type { IconName } from '@intafaced/ui/app';
import { marketCoin, marketName, num } from '../../../data';
import type { Preferences } from '../../../shared/preferences';
import { ADDRESS_MIN, inRange, type ActivityFilters } from './activity-filter';
import {
  fillParts,
  orderLines,
  perpFillOf,
  recordCloses,
  sameMove,
  VENUE_ACCOUNT,
  WALLET_ACCOUNT,
  type LineState,
  type SourceLine,
  type VenueFillRecord,
  type VenueOrderHistoryRead,
} from './activity-sources';
import type { ActivityGroup } from './activity-view';
import { groupInAsset, titleOf as bankTitleOf } from './activity-view';
import type { activityPageCopy } from './activity-page-copy';
import type { moneyCopy } from './copy';
import { add, dec, str, SCALE, type Scaled } from '../../../data/decimal';
import type { ActivityItem } from './deps';

type Zone = Preferences['timeZone'];
export type T = ReturnType<typeof activityPageCopy.useCopy>['t'];
export type BankT = ReturnType<typeof moneyCopy.useCopy>['t'];

export const CHIPS = ['all', 'trades', 'orders', 'deposits', 'transfers', 'fees'] as const;
export type Chip = (typeof CHIPS)[number];
export type Place = 'wallet' | 'trading' | 'spending' | 'main';

export interface Money {
  readonly amount: string;
  readonly asset: string;
}

interface EntryPart {
  readonly at: string;
  readonly flow: string | null;
  readonly fees: readonly Money[] | null;
}

export interface Entry {
  readonly id: string;
  readonly source: SourceLine['source'] | 'ledger';
  readonly sourceName: string | null;
  readonly kind: string;
  readonly taxKind: string | null;
  readonly chip: Exclude<Chip, 'all'> | null;
  readonly icon: IconName;
  readonly place: Place;
  readonly places: readonly Place[];
  readonly at: string;
  readonly state: LineState;
  readonly title: string;
  readonly status: string;
  readonly detail: string | null;
  readonly also: string | null;
  readonly sign: '+' | '−' | '';
  readonly money: { readonly amount: string | null; readonly asset: string };
  readonly said: string;
  readonly facts: readonly { readonly label: string; readonly value: string; readonly mono?: boolean }[];
  readonly fees: readonly Money[] | null;
  readonly feeOnly: boolean;
  readonly parts?: readonly EntryPart[];
  readonly assets: readonly string[];
  readonly coin: string | null;
  readonly ref: string;
  readonly refLabel: 'Reference' | 'Order id';
  readonly fills: readonly string[];
  readonly note: string | null;
  readonly words: string;
  readonly address: string | null;
  readonly line: SourceLine | null;
  readonly group: ActivityGroup | null;
}

const signed = (value: string): Scaled => dec(value) ?? 0n;
const ceilTimes = (a: Scaled, b: Scaled): Scaled => (a * b + SCALE - 1n) / SCALE;
export const shortRef = (ref: string): string => (ref.length > 14 ? `${ref.slice(0, 6)}…${ref.slice(-4)}` : ref);

export const moneyText = (value: string): string => num.exactPrice(value);
const coinText = (value: string): string => num.exact(value);
export const isMoney = (asset: string): boolean => /^(USDC|USDT|USD)$/.test(asset);
export const amountIn = (value: string, asset: string): string => `${isMoney(asset) ? moneyText(value) : coinText(value)} ${asset}`;

function feesOf(records: readonly VenueFillRecord[]): { fees: Money[] | null; venue: Money[]; ours: Money[] } {
  const gather = (of: (record: VenueFillRecord) => string) => {
    const byAsset = new Map<string, Scaled>();
    for (const record of records) {
      const asset = coinName(record.feeAsset);
      byAsset.set(asset, add(byAsset.get(asset) ?? 0n, signed(of(record))));
    }
    return [...byAsset].map(([asset, amount]) => ({ asset, amount: str(amount) }));
  };
  const inMoney = records.map((record) => {
    const fee = add(signed(record.venueFee), signed(record.builderFee));
    const asset = coinName(record.feeAsset);
    if (isMoney(asset)) return { asset, amount: str(fee) };
    const [base, quote] = marketName(record.market).split(/[-/]/);
    if (base !== asset || !quote) return null;
    return {
      asset: quote === 'PERP' ? 'USDC' : quote,
      amount: str(fee < 0n ? -ceilTimes(-fee, signed(record.price)) : ceilTimes(fee, signed(record.price))),
    };
  });
  return {
    fees: inMoney.some((fee) => fee === null) ? null : (inMoney as Money[]),
    venue: gather((record) => record.venueFee),
    ours: gather((record) => record.builderFee),
  };
}

function feeWords(list: readonly Money[], t: T, none: string): string {
  const shown = list.filter((fee) => signed(fee.amount) !== 0n);
  if (shown.length === 0) return none;
  return shown
    .map((fee) =>
      fee.amount.startsWith('-') ? t('Rebate', { amount: amountIn(fee.amount.slice(1), fee.asset) }) : amountIn(fee.amount, fee.asset),
    )
    .join(' · ');
}
const CHIP_OF: Partial<Record<string, Exclude<Chip, 'all'>>> = {
  trade: 'trades',
  convert: 'trades',
  order_hold: 'orders',
  order_cancelled: 'orders',
  order_release: 'orders',
  deposit: 'deposits',
  welcome_funds: 'deposits',
  withdrawal: 'deposits',
  transfer_in: 'transfers',
  transfer_out: 'transfers',
  space_move: 'transfers',
  payment: 'transfers',
  fee: 'fees',
  funding: 'fees',
};

const ICON_OF: Partial<Record<string, IconName>> = {
  trade: 'trade',
  convert: 'swap',
  order_hold: 'clock',
  order_cancelled: 'close',
  order_release: 'close',
  deposit: 'deposit',
  welcome_funds: 'receive',
  withdrawal: 'withdraw',
  transfer_in: 'receive',
  transfer_out: 'send',
  space_move: 'arrow',
  payment: 'pay',
  fee: 'fees',
  funding: 'clock',
  earn: 'layers',
  staking: 'lock',
  reward: 'spark',
};

function stateWord(line: SourceLine, t: T): string {
  switch (line.state) {
    case 'completed':
      return t('Completed');
    case 'set_aside':
      return t('Set aside');
    case 'cancelled':
      return t('Cancelled');
    case 'failed':
      return t('Failed');
    case 'pending':
      if (line.detail?.kind === 'withdrawal' && line.detail.slow)
        return t(line.detail.slow === 'late' ? 'Taking longer than usual' : 'No answer yet');
      return t('Pending');
    case 'confirming':
      return line.detail?.kind === 'confirming'
        ? t('Confirming {count} of {required}', { count: String(line.detail.confirmations), required: String(line.detail.required) })
        : t('Confirming');
    default:
      return t('Not credited');
  }
}

interface Drawn {
  readonly title: string;
  readonly status?: string;
  readonly detail?: string | null;
  readonly also?: string | null;
  readonly sign?: Entry['sign'];
  readonly money?: Entry['money'];
  readonly facts?: Entry['facts'];
  readonly fees?: Entry['fees'];
  readonly feeOnly?: boolean;
  readonly parts?: Entry['parts'];
  readonly coin?: string | null;
  readonly assets?: readonly string[];
  readonly fills?: readonly string[];
}

const some = (...facts: (Entry['facts'][number] | null)[]): Entry['facts'] => facts.filter((fact) => fact !== null);

function holdFact(
  line: SourceLine,
  lines: readonly SourceLine[],
  order: VenueOrderHistoryRead['order'] | null,
  t: T,
): Entry['facts'][number] | null {
  const parts = fillParts(orderLines(lines, line), order);
  const held = parts.find((part) => part.part === 'held');
  if (!held || !order) return null;
  const amount = amountIn(held.amount, held.asset);
  const back = parts.find((part) => part.part === 'released');
  const value =
    signed(order.locked) > 0n
      ? t('Hold kept', { amount, left: amountIn(order.locked, coinName(order.lockedAsset)) })
      : back
        ? t('Hold returned', { amount, back: amountIn(back.amount, back.asset) })
        : t('Hold used', { amount });
  return { label: t('Hold'), value };
}

function drawTrade(
  line: SourceLine,
  detail: Extract<SourceLine['detail'], { kind: 'trade' }>,
  hold: Entry['facts'][number] | null,
  t: T,
): Drawn {
  const { records, quote } = detail;
  const market = marketName(records[0]?.market ?? line.asset);
  const { fees, venue, ours } = feesOf(records);
  const buy = detail.side === 'buy';
  const price = records.length === 1 ? num.exactPrice(records[0]!.price) : num.price(averageOf(records));
  const size = t('{amount} {base} at {price}', { amount: coinText(line.amount), base: line.asset, price });
  const fills = records.map((record) => record.fillId);
  const feeFacts = some(
    { label: t('Venue fee'), value: feeWords(venue, t, t('None')) },
    { label: t('Our fee'), value: feeWords(ours, t, buy ? t('None on a buy') : t('None')) },
    records.length > 1 ? { label: t('Fills'), value: t('{count} parts', { count: String(records.length) }) } : null,
  );
  const perp = perpFillOf(line);
  if (perp) {
    const { move, closing, shown } = perp;
    const sign = !shown || shown.amount === '0' ? '' : shown.up ? '+' : '−';
    const title = !move
      ? t(buy ? 'Bought {asset}' : 'Sold {asset}', { asset: market })
      : move.turn === 'turned'
        ? t(move.side === 'long' ? 'turned long' : 'turned short', { market })
        : t(`${move.side} ${move.turn}` as const, { market });
    return {
      title,
      status: !closing && sign === '−' ? t('Fee paid') : t('Filled'),
      detail: size,
      sign,
      money: { amount: shown?.amount ?? null, asset: shown?.asset ?? quote.asset },
      facts: some(
        { label: t('Detail'), value: size },
        closing
          ? { label: t('Result'), value: shown ? `${sign === '−' ? '−' : ''}${amountIn(shown.amount, shown.asset)}` : t('Not known') }
          : null,
        hold,
        ...feeFacts,
      ),
      fees,
      feeOnly: !closing,
      parts: records.map((record) => ({
        at: record.at,
        flow: recordCloses(record) ? record.realisedPnl : '0',
        fees: feesOf([record]).fees,
      })),
      coin: marketCoin(market),
      assets: [line.asset, quote.asset],
      fills,
    };
  }
  const spent = buy ? { amount: quote.amount, asset: quote.asset } : { amount: line.amount, asset: line.asset };
  const got = buy ? { amount: line.amount, asset: line.asset } : { amount: quote.amount, asset: quote.asset };
  const rate = t('Rate {base} {price} {quote}', { base: line.asset, price, quote: quote.asset });
  return {
    title: detail.convert
      ? t('Converted {from} to {to}', detail.convert)
      : t(buy ? 'Bought {asset}' : 'Sold {asset}', { asset: line.asset }),
    status: detail.convert ? t('Settled') : t('Filled'),
    detail: detail.convert ? rate : size,
    also: `${buy ? '+' : '−'}${coinText(line.amount)} ${line.asset}`,
    sign: buy ? '−' : '+',
    money: { amount: quote.amount, asset: quote.asset },
    facts: some(
      { label: t('Paid'), value: amountIn(spent.amount, spent.asset) },
      { label: t('Received'), value: amountIn(got.amount, got.asset) },
      { label: t('Detail'), value: detail.convert ? rate : size },
      hold,
      ...feeFacts,
    ),
    fees,
    parts: records.map((record, index) => ({
      at: record.at,
      flow: `${buy ? '-' : ''}${detail.fills?.[index]?.quoteAmount ?? quote.amount}`,
      fees: feesOf([record]).fees,
    })),
    coin: line.asset,
    assets: [line.asset, quote.asset],
    fills,
  };
}

function averageOf(records: readonly VenueFillRecord[]): string {
  const size = records.reduce((sum, r) => add(sum, signed(r.size)), 0n);
  const value = records.reduce((sum, r) => add(sum, signed(r.price) * signed(r.size)), 0n);
  return size === 0n ? '0' : str(value / size);
}

function drawLine(line: SourceLine, owner: string | null, hold: Entry['facts'][number] | null, bank: BankT, t: T): Drawn {
  const { detail } = line;
  const known = (fee: { known: true; value: string } | { known: false }) =>
    fee.known ? (signed(fee.value) === 0n ? t('None') : amountIn(fee.value, line.asset)) : t('Not known');
  if (detail?.kind === 'trade') return drawTrade(line, detail, hold, t);
  if (detail?.kind === 'order') {
    const what =
      detail.type && /^[a-z_ ]+$/i.test(detail.type) ? `${detail.base} ${detail.type.replaceAll('_', ' ').toLowerCase()}` : detail.base;
    const size = t('{amount} {base} at {price}', {
      amount: coinText(detail.orderAmount),
      base: detail.base,
      price: num.exactPrice(detail.price),
    });
    const open = detail.status === 'open';
    return {
      title: t(
        open ? (detail.side === 'buy' ? 'buy resting' : 'sell resting') : detail.side === 'buy' ? 'buy cancelled' : 'sell cancelled',
        { what },
      ),
      detail: size,
      sign: '',
      facts: some(
        { label: t('Detail'), value: size },
        {
          label: t('Held'),
          value: open ? amountIn(line.amount, line.asset) : t('Returned {amount}', { amount: amountIn(line.amount, line.asset) }),
        },
      ),
      coin: detail.base,
      assets: [detail.base, detail.quote, line.asset],
    };
  }
  if (detail?.kind === 'funding') {
    const market = marketName(detail.market);
    const base = marketCoin(market);
    const words = `${t(detail.side === 'long' ? 'Long {size} {base}' : 'Short {size} {base}', { size: coinText(detail.size), base })}, ${t('{count} hours', { count: String(detail.payments) })}`;
    return {
      title: t(line.direction === 'in' ? 'Funding received, {market}' : 'Funding paid, {market}', { market }),
      status: t('Settled'),
      detail: words,
      facts: [{ label: t('Detail'), value: words }],
      fees: line.direction === 'out' ? [{ amount: line.amount, asset: line.asset }] : null,
      feeOnly: line.direction === 'out',
      coin: base,
      assets: [base, line.asset],
    };
  }
  if (line.source === 'venue' && line.kind === 'deposit')
    return {
      title: t('Deposit to trading account'),
      detail: t('From your wallet'),
      sign: line.state === 'completed' ? '−' : '',
      facts: [{ label: t('Detail'), value: t('From your wallet') }],
    };
  if (line.source === 'venue' && line.kind === 'transfer_in')
    return {
      title: t('Received {asset}', { asset: line.asset }),
      detail: t('At {name}', { name: line.sourceName }),
      facts: [{ label: t('Detail'), value: t('At {name}', { name: line.sourceName }) }],
    };
  if (detail?.kind === 'withdrawal') {
    const home = owner !== null && detail.destination?.toLowerCase() === owner.toLowerCase();
    const to = home || detail.destination === null ? t('To your wallet') : t('To {who}', { who: detail.destination });
    return {
      title: home || detail.destination === null ? t('Withdrawal to your wallet') : t('Withdrawal'),
      detail: to,
      facts: some(
        { label: t('Detail'), value: to },
        detail.network ? { label: t('Network'), value: detail.network } : null,
        { label: t('Venue fee'), value: known(detail.fee) },
        { label: t('Network fee'), value: known(detail.networkFee) },
      ),
      fees: detail.fee.known ? [{ amount: detail.fee.value, asset: line.asset }] : null,
    };
  }
  if (line.source === 'wallet') {
    const incoming = line.direction === 'in';
    const who = shortRef(line.counterparty ?? '');
    const words = t('{place}, {venue}', { place: t(incoming ? 'From {who}' : 'To {who}', { who }), venue: line.sourceName });
    return {
      title: t(incoming ? 'Received {asset}' : 'Sent {asset}', { asset: line.asset }),
      detail: words,
      facts: [{ label: t('Detail'), value: t(incoming ? 'From {who}' : 'To {who}', { who: line.counterparty ?? '' }) }],
    };
  }
  const words =
    detail?.kind === 'sent_to'
      ? t('To {who}', { who: detail.address })
      : detail?.kind === 'space'
        ? t('In {name}', { name: detail.name })
        : t('At {name}', { name: line.sourceName });
  return {
    title: bankTitleOf(
      {
        kind: line.kind === 'order_cancelled' || line.kind === 'funding' ? 'other' : line.kind,
        direction: line.direction,
        counterparty: null,
      } as ActivityItem,
      bank,
      (key, handle) => bank(key, { handle }),
    ),
    detail: words,
    facts: [{ label: t('Detail'), value: words }],
    fees: line.kind === 'fee' ? [{ amount: line.amount, asset: line.asset }] : null,
    feeOnly: line.kind === 'fee',
  };
}

function noteOf(line: SourceLine, notes: ReadonlyMap<string, string>): string | null {
  const own = notes.get(line.entry?.id ?? line.id);
  if (own !== undefined || line.detail?.kind !== 'trade') return own ?? null;
  for (const { fillId } of line.detail.records) {
    const early = notes.get(`venue:fill:${fillId}`);
    if (early !== undefined) return early;
  }
  return null;
}

export const PLACE: Readonly<Record<SourceLine['source'], Place>> = { wallet: 'wallet', venue: 'trading', partner: 'spending' };

export function sourceEntries(
  lines: readonly SourceLine[],
  from: {
    owner: string | null;
    orders: readonly VenueOrderHistoryRead[];
    notes: ReadonlyMap<string, string>;
    t: T;
    bank: BankT;
  },
): Entry[] {
  const { owner, t, bank } = from;
  const moved = new Map<string, SourceLine>();
  for (const line of lines)
    if (line.source === 'venue' && (line.kind === 'deposit' || line.kind === 'withdrawal')) moved.set(line.ref.toLowerCase(), line);
  const twinOf = (line: SourceLine) => {
    const venue = line.source === 'wallet' ? moved.get(line.ref.toLowerCase()) : undefined;
    return venue && venue.kind === (line.direction === 'out' ? 'deposit' : 'withdrawal') && sameMove(line, venue) ? venue : null;
  };
  const twins = lines.filter((line) => twinOf(line) !== null);
  const sentTo = new Map(
    twins.flatMap((line) => (line.direction === 'out' && line.counterparty ? [[line.ref.toLowerCase(), line.counterparty] as const] : [])),
  );
  const wallet = new Set(twins.map((line) => `${line.direction}:${line.ref}`));
  const orders = new Map(
    from.orders.flatMap(({ order }) => (order.venueClientOrderId ? [[order.venueClientOrderId.toLowerCase(), order] as const] : [])),
  );
  return lines.flatMap((line) => {
    const received = line.direction === 'in' && (line.source === 'wallet' || (line.source === 'venue' && line.kind === 'transfer_in'));
    if (twinOf(line)) return [];
    const order = line.detail?.kind === 'trade' && line.detail.order ? (orders.get(line.detail.order.toLowerCase()) ?? null) : null;
    const drawn = drawLine(line, owner, holdFact(line, lines, order, t), bank, t);
    const money = drawn.money ?? { amount: line.amount, asset: line.asset };
    const deposit = line.source === 'venue' && line.kind === 'deposit';
    const both = deposit || (line.kind === 'withdrawal' && line.source === 'venue' && wallet.has(`in:${line.ref.toLowerCase()}`));
    const place: Place = deposit ? 'wallet' : PLACE[line.source];
    const settled = line.state === 'completed' || line.state === 'pending';
    const sign = drawn.sign ?? (settled ? (line.direction === 'in' ? '+' : '−') : '');
    const isOrder = line.detail?.kind === 'order';
    return [
      {
        id: line.id,
        source: line.source,
        sourceName: line.sourceName,
        kind: line.kind,
        taxKind:
          line.kind === 'order_cancelled'
            ? 'order_release'
            : line.kind === 'funding'
              ? line.direction === 'out'
                ? 'fee'
                : 'earn'
              : line.kind,
        chip: received ? ('deposits' as const) : (CHIP_OF[line.kind] ?? null),
        icon: received ? ('receive' as const) : (ICON_OF[line.kind] ?? ('money' as const)),
        place,
        places: both ? (['wallet', 'trading'] as const) : [place],
        at: line.at,
        state: line.state,
        title: drawn.title,
        status: line.state === 'completed' ? (drawn.status ?? t('Completed')) : stateWord(line, t),
        detail: drawn.detail ?? null,
        also: drawn.also ?? null,
        sign,
        money,
        said:
          money.amount === null
            ? t('Not known')
            : line.baseUnits
              ? t('{amount} base units of {asset}', { amount: `${sign}${coinText(line.amount)}`, asset: line.asset })
              : `${sign}${amountIn(money.amount, money.asset)}`,
        facts: drawn.facts ?? [],
        fees: drawn.fees ?? null,
        feeOnly: drawn.feeOnly ?? false,
        parts: drawn.parts,
        assets: drawn.assets ?? [line.asset],
        coin: drawn.coin ?? (isMoney(line.asset) || line.baseUnits ? null : line.asset),
        ref: line.ref,
        address:
          line.detail?.kind === 'withdrawal'
            ? line.detail.destination
            : line.detail?.kind === 'sent_to'
              ? line.detail.address
              : deposit
                ? (sentTo.get(line.ref.toLowerCase()) ?? null)
                : line.direction === 'out'
                  ? (line.counterparty ?? null)
                  : null,
        refLabel: isOrder ? ('Order id' as const) : ('Reference' as const),
        fills: drawn.fills ?? [],
        note: noteOf(line, from.notes),
        words: [
          drawn.title,
          drawn.detail,
          money.amount,
          money.asset,
          line.asset,
          line.amount,
          line.ref,
          line.sourceName,
          line.counterparty,
          ...(drawn.fills ?? []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
        line,
        group: null,
      },
    ];
  });
}

export function ledgerEntries(groups: readonly ActivityGroup[], from: { t: T; bank: BankT }): Entry[] {
  const { t, bank } = from;
  const say = (money: Money) => amountIn(money.amount, money.asset);
  return groups.map((group) => {
    const { main, counter } = group;
    const cancelled = group.kind === 'cancelled';
    const holding = group.kind === 'open' || main.kind === 'order_hold';
    const traded = group.kind === 'trade';
    const up = main.direction === 'in';
    const price = traded && counter && signed(main.amount) !== 0n ? str((signed(counter.amount) * SCALE) / signed(main.amount)) : null;
    const cash = counter && !isMoney(main.asset) ? counter : null;
    const money: Money = cash ? { amount: cash.amount, asset: cash.asset } : { amount: main.amount, asset: main.asset };
    const direction = cash ? cash.direction : main.direction;
    const sign: Entry['sign'] = cancelled || holding ? '' : direction === 'in' ? '+' : '−';
    const convert = traded && main.kind === 'convert' && counter;
    const coin = cash ? main.asset : counter && !isMoney(counter.asset) ? counter.asset : isMoney(main.asset) ? null : main.asset;
    const other = group.notes.find((hold) => hold.asset !== main.asset && !isMoney(hold.asset)) ?? null;
    const base =
      cash || !isMoney(main.asset)
        ? main
        : (counter ?? (other ? { asset: other.asset, direction: up ? ('out' as const) : ('in' as const) } : null));
    const title = cancelled
      ? t('Order cancelled')
      : convert
        ? t('Converted {from} to {to}', up ? { from: counter.asset, to: main.asset } : { from: main.asset, to: counter.asset })
        : main.kind === 'trade' && base
          ? t(base.direction === 'in' ? 'Bought {asset}' : 'Sold {asset}', { asset: base.asset })
          : bankTitleOf(main, bank, (key, handle) => bank(key, { handle }));
    const detail =
      traded && price && cash
        ? t('{amount} {base} at {price}', { amount: coinText(main.amount), base: main.asset, price: num.price(price) })
        : main.spaceName
          ? t('In {name}', { name: main.spaceName })
          : (main.paymentNote ?? (main.address ? t('To {who}', { who: main.address }) : null));
    const spent = counter ? (counter.direction === 'out' ? counter : { amount: main.amount, asset: main.asset }) : null;
    const got = counter ? (counter.direction === 'in' ? counter : { amount: main.amount, asset: main.asset }) : null;
    const feeValue = (fee: string | null, none: string) =>
      fee === null ? t('Not known') : signed(fee) === 0n ? none : amountIn(fee, main.asset);
    const note = [main, ...group.lines].find((line) => line.privateNote)?.privateNote ?? null;
    return {
      id: group.id,
      source: main.heldAt ? 'partner' : 'ledger',
      sourceName: main.heldAt?.label ?? null,
      kind: main.kind,
      taxKind: main.kind,
      chip: traded ? 'trades' : (CHIP_OF[main.kind] ?? null),
      icon: ICON_OF[main.kind] ?? 'money',
      place: 'main',
      places: ['main'],
      at: main.postedAt,
      state: cancelled ? 'cancelled' : holding ? 'set_aside' : 'completed',
      title,
      status: cancelled ? t('Cancelled') : holding ? t('Set aside') : traded ? (convert ? t('Settled') : t('Filled')) : t('Completed'),
      detail,
      also: cash ? `${up ? '+' : '−'}${coinText(main.amount)} ${main.asset}` : null,
      sign,
      money,
      said: `${sign}${say(money)}`,
      facts: some(
        spent ? { label: t('Paid'), value: say(spent) } : null,
        got ? { label: t('Received'), value: say(got) } : null,
        detail ? { label: t('Detail'), value: detail } : null,
        ...group.notes.map((hold) => ({
          label: t('Hold'),
          value: t(hold.direction === 'out' ? 'Set aside {amount}' : 'Returned {amount}', { amount: say(hold) }),
        })),
        ...(group.fees.length > 0 ? [{ label: t('Fee'), value: group.fees.map(say).join(' · ') }] : []),
        main.fees ? { label: t('Fee'), value: feeValue(main.fees.fee, t('None')) } : null,
        main.fees ? { label: t('Network fee'), value: feeValue(main.fees.networkFee, t('None')) } : null,
      ),
      fees: main.kind === 'fee' ? [{ amount: main.amount, asset: main.asset }] : group.fees.length > 0 ? group.fees : null,
      feeOnly: main.kind === 'fee',
      assets: [...new Set(group.lines.map((line) => line.asset))],
      coin,
      ref: main.txId,
      refLabel: 'Reference' as const,
      address: main.address ?? null,
      fills: [],
      note,
      words: [
        title,
        detail,
        money.amount,
        money.asset,
        main.kind,
        main.counterparty?.handle,
        ...group.lines.flatMap((line) => [
          line.asset,
          line.amount,
          line.txId,
          line.id,
          line.orderId,
          line.spaceName,
          line.counterparty?.handle,
        ]),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase(),
      line: null,
      group,
    } satisfies Entry;
  });
}

const ACCOUNT_PLACE: Readonly<Record<string, Place>> = { [WALLET_ACCOUNT]: 'wallet', [VENUE_ACCOUNT]: 'trading' };

export function keepEntry(entry: Entry, filters: ActivityFilters, zone: Zone, asset: string | null): boolean {
  if (asset && !(entry.group ? groupInAsset(entry.group, asset) : entry.assets.includes(asset))) return false;
  if (filters.dir !== 'all' && entry.sign !== (filters.dir === 'in' ? '+' : '−')) return false;
  if (!inRange(entry.at, filters, zone)) return false;
  if (filters.hasNote && entry.note === null) return false;
  if (filters.accountId && entry.line && !entry.places.includes(ACCOUNT_PLACE[filters.accountId] ?? 'spending')) return false;
  if (/^\d{4}$/.test(filters.year) && new Date(entry.at).getUTCFullYear() !== Number(filters.year)) return false;
  const address = filters.address.trim().toLowerCase();
  if (address.length >= ADDRESS_MIN && entry.line && !entry.address?.toLowerCase().includes(address)) return false;
  const needle = filters.q.trim().replace(/^@/, '').toLowerCase();
  return needle === '' || needle.split(/\s+/).every((word) => entry.words.includes(word));
}

export const inChip = (entry: Entry, chip: Chip): boolean => chip === 'all' || entry.chip === chip;

const partsOf = (entry: Entry): readonly EntryPart[] => {
  const { amount } = entry.money;
  const flow = entry.feeOnly || entry.sign === '' ? '0' : amount;
  return entry.parts ?? [{ at: entry.at, flow: flow !== null && entry.sign === '−' ? `-${flow}` : flow, fees: entry.fees ?? [] }];
};

export function monthFigures(
  entries: readonly Entry[],
  unit: string,
  within: (at: string) => boolean = () => true,
): { in: string | null; out: string | null; fees: string | null } {
  let flowsKnown = true;
  let incoming = 0n;
  let outgoing = 0n;
  let fees: Scaled | null = 0n;
  for (const entry of entries) {
    if (entry.state !== 'completed' && entry.state !== 'pending') continue;
    for (const part of partsOf(entry)) {
      if (!within(part.at)) continue;
      if (entry.money.asset === unit) {
        if (part.flow === null) flowsKnown = false;
        else if (signed(part.flow) > 0n) incoming = add(incoming, signed(part.flow));
        else outgoing = add(outgoing, -signed(part.flow));
      }
      if (part.fees === null) fees = null;
      for (const fee of part.fees ?? []) if (fees !== null && fee.asset === unit) fees = add(fees, signed(fee.amount));
    }
  }
  return { in: flowsKnown ? str(incoming) : null, out: flowsKnown ? str(outgoing) : null, fees: fees === null ? null : str(fees) };
}
