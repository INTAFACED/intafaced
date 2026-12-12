import { useMemo, useState, type ReactNode } from 'react';
import { Door, Icon, Key, Panel, PanelLink, PLine, Row, Rows, SheetFootEnd, StatusWord, Table, Tag, What } from '@intafaced/ui/app';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';
import { usePolled } from '../../../protocol';
import type { VenueBalance, VenueOrder, VenueUp } from '../../venue-api';
import type { ConvertPair, Conversion } from '../../venue-convert-api';
import type { VenueMode } from '../../use-venue-mode';
import {
  DeskSigningContext,
  WalletBar,
  VenueFrame,
  useOwnMadeWalletConnectedOnEveryDevice,
  useOwner,
  useVenueApi,
} from '../../venue/VenueKit';
import { useDeskSession, VenueSessionPanel } from '../../venue/VenueSession';
import { DepositDialog } from '../desk/VenueAccountPanel';
import { typedDecimal } from '../kit-parts';
import {
  AmountEntry,
  AmountPad,
  CoinMark,
  DrawnIcon,
  PickRow,
  QuickKeys,
  SheetBody,
  SheetDialog,
  SheetFrame,
  SheetHead,
  SheetLine,
  SheetLines,
  SheetNotice,
  SheetState,
  TradeTabs,
} from '../sheet-parts';
import { convertCopy } from '../convert/copy';
import { venueConvertCopy } from '../convert/venue-convert-copy';
import { useConvertApi, useVenueConversion, type VenueConversion } from '../convert/venue-conversion';
import { AssetPicker } from './AssetPicker';
import { ACTIVITY_HREF } from './BuyCard';
import { buyCopy } from './copy';

/**
 * /trade/buy on a venue stack (the beta): the drawn Trade sheet (families/money.md, "Trade sheet") over the person's own
 * trading account. Buy and Sell are one conversion each on the venue between USDC and the coin, run through the same
 * quote, signed accept and lost-answer note as Convert (useVenueConversion); we hold none of it.
 */
type Side = 'buy' | 'sell';
const PAY = 'USDC';
const POLL_MS = 5_000;

const units = (v: string): bigint | null => {
  try {
    return parseAmount(v.trim());
  } catch {
    return null;
  }
};
/** a decimal string cut (never rounded up) to `places`: what Half and Max may offer */
export function cutTo(value: string, places: number): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const kept = fraction.slice(0, places).replace(/0+$/, '');
  return kept ? `${whole}.${kept}` : whole;
}
const freeOf = (balances: readonly VenueBalance[] | null | undefined, asset: string): string | null =>
  balances ? (balances.find((b) => b.asset === asset)?.free ?? '0') : null;
const placesOf = (step: string): number => (step.includes('.') ? step.split('.')[1]!.replace(/0+$/, '').length : 0);

export function VenueBuyRoom({
  mode,
  asked,
  side,
  onSide,
  head,
}: {
  mode: Extract<VenueMode, { mode: 'on' }>;
  asked: string | null;
  side: Side;
  onSide: (side: Side) => void;
  head: ReactNode;
}) {
  const vt = venueConvertCopy.useCopy().t;
  const ct = convertCopy.useCopy().t;
  const { t } = buyCopy.useCopy();
  if (!mode.status.available)
    return (
      <>
        {head}
        <div data-testid="buy-desk" className="app-tradepage" data-venue="">
          <SheetFrame testId="buy-card" label={t('Buy or sell')}>
            <SheetHead title={t('Trade')} />
            <SheetBody>
              <SheetState kind="error" title={vt('Venue unavailable')} onRetry={mode.reload} retryLabel={ct('Retry')} />
            </SheetBody>
          </SheetFrame>
        </div>
      </>
    );
  return (
    <VenueFrame mode={mode}>
      <VenueBuyPage status={mode.status} asked={asked} side={side} onSide={onSide} head={head} />
    </VenueFrame>
  );
}

function VenueBuyPage({
  status,
  asked,
  side,
  onSide,
  head,
}: {
  status: VenueUp;
  asked: string | null;
  side: Side;
  onSide: (side: Side) => void;
  head: ReactNode;
}) {
  useOwnMadeWalletConnectedOnEveryDevice();
  const owner = useOwner();
  const session = useDeskSession(owner, status);
  const convert = useConvertApi();
  const pairsRead = usePolled((signal) => convert.pairs(signal), 'buy-venue-pairs', 15_000);
  const pairs = useMemo(() => (pairsRead.data?.pairs ?? []).filter((p) => p.quote === PAY), [pairsRead.data]);
  return (
    <DeskSigningContext.Provider value={session.signing}>
      {head}
      <div data-testid="buy-desk" className="app-tradepage" data-venue="">
        <div className="app-tradepage__side">
          {owner ? (
            <VenueSheet
              key={owner}
              status={status}
              owner={owner}
              pairs={pairs}
              pairsRead={pairsRead}
              paused={pairsRead.data?.paused ?? false}
              asked={asked}
              side={side}
              onSide={onSide}
            />
          ) : (
            <NoWalletSheet />
          )}
        </div>
        <div className="app-tradepage__side app-tradepage__lists">
          {owner ? <VenueLists owner={owner} status={status} pairs={pairs} /> : null}
          <DeskDoor />
          <div data-testid="buy-wallet">
            <WalletBar />
            {owner ? <VenueSessionPanel session={session} owner={owner} status={status} /> : null}
          </div>
        </div>
      </div>
    </DeskSigningContext.Provider>
  );
}

function NoWalletSheet() {
  const { t } = buyCopy.useCopy();
  return (
    <SheetFrame testId="buy-card" label={t('Buy or sell')} marks={{ 'data-mode': 'venue' }}>
      <SheetHead title={t('Trade')} />
      <SheetBody>
        <SheetState kind="empty" title={t('Connect to trade title')} body={t('Connect to trade body')} />
      </SheetBody>
    </SheetFrame>
  );
}

function VenueSheet({
  status,
  owner,
  pairs,
  pairsRead,
  paused,
  asked,
  side,
  onSide,
}: {
  status: VenueUp;
  owner: string;
  pairs: readonly ConvertPair[];
  pairsRead: { data: unknown; failure: unknown; reload: () => void };
  paused: boolean;
  asked: string | null;
  side: Side;
  onSide: (side: Side) => void;
}) {
  const { t } = buyCopy.useCopy();
  const ct = convertCopy.useCopy().t;
  const vt = venueConvertCopy.useCopy().t;
  const conversion = useVenueConversion(owner);
  const [base, setBase] = useState<string | null>(asked);
  const [amount, setAmount] = useState('');
  const [picking, setPicking] = useState(false);
  const [deposit, setDeposit] = useState(false);
  const pair = pairs.find((p) => p.base === base) ?? pairs[0] ?? null;
  const buying = side === 'buy';
  const frame = (children: ReactNode) => (
    <SheetFrame testId="buy-card" label={t('Buy or sell')} marks={{ 'data-mode': 'venue' }} busy={conversion.busy}>
      {children}
    </SheetFrame>
  );
  const tabs = (
    <div data-testid="buy-form__top">
      <TradeTabs
        chosen={side}
        label={t('Buy or sell')}
        words={{ buy: t('Buy'), sell: t('Sell'), convert: ct('Convert') }}
        onSide={(next) => {
          if (next === side) return;
          setAmount('');
          conversion.reset();
          onSide(next);
        }}
      />
    </div>
  );
  if (!pairsRead.data)
    return frame(
      <>
        <SheetHead title={t('Trade')} end={<TestTag test={status.test} />} />
        {tabs}
        <SheetBody>
          {pairsRead.failure ? (
            <SheetState kind="error" title={vt('Pairs unread')} onRetry={pairsRead.reload} retryLabel={ct('Retry')} />
          ) : (
            <SheetState kind="loading" rows={4} label={t('Buy or sell')} />
          )}
        </SheetBody>
      </>,
    );
  if (!pair)
    return frame(
      <>
        <SheetHead title={t('Trade')} end={<TestTag test={status.test} />} />
        {tabs}
        <SheetBody>
          <SheetState
            kind="empty"
            title={t('No coins title')}
            body={t('No coins body')}
            action={{ label: t('Go to Markets'), href: '/trade' }}
          />
        </SheetBody>
      </>,
    );
  if (conversion.unknown) return frame(<WaitingResult conversion={conversion} />);
  if (conversion.done)
    return frame(
      <VenueReceipt
        owner={owner}
        done={conversion.done}
        coin={pair.base}
        side={side}
        onDone={() => {
          setAmount('');
          conversion.reset();
        }}
      />,
    );

  const spend = buying ? PAY : pair.base;
  const balances = conversion.account.balances.data?.value ?? null;
  const free = freeOf(balances, spend);
  const places = buying ? 2 : placesOf(pair.lotSize);
  const typed = units(amount);
  const short = typed !== null && typed > 0n && free !== null && typed > parseAmount(free);
  const min = pair.minOrderNotional ?? null;
  const tooSmall = !short && buying && typed !== null && typed > 0n && min !== null && typed < parseAmount(min);
  const empty = free !== null && parseAmount(free) === 0n;
  const ready = typed !== null && typed > 0n && !short && !tooSmall && !paused;
  const hint = short
    ? t('Not enough {asset}. You have {value} available.', { asset: spend, value: displayAmount(free) })
    : tooSmall
      ? vt('Too small', { min: displayAmount(min), asset: PAY })
      : null;
  const quick = (fraction: 1n | 2n) => {
    if (free === null) return;
    setAmount(cutTo(formatAmount(parseAmount(free) / fraction), places));
    conversion.reset();
  };
  const type = (raw: string) => {
    const next = typedDecimal(raw, places);
    if (next === null || next === amount) return;
    conversion.reset();
    setAmount(next);
  };
  const review = async () => {
    if (!ready) return;
    const got = await conversion.getPrice({ from: buying ? PAY : pair.base, to: buying ? pair.base : PAY, amount: typed });
    if (got) conversion.setReviewing(true);
  };
  const asking = conversion.quote.state === 'asking';

  return frame(
    <>
      <SheetHead title={t('Trade')} end={<TestTag test={status.test} />} />
      {tabs}
      <SheetBody>
        <AmountEntry
          label={t('Amount in {unit}', { unit: spend })}
          unit={spend}
          value={amount}
          onChange={type}
          onBlur={() => {
            if (amount.endsWith('.')) setAmount(amount.slice(0, -1));
          }}
          invalid={Boolean(hint)}
          hint={hint ?? undefined}
          hintRole={hint ? 'alert' : undefined}
          note={
            <span data-testid="available">
              {vt('Available on venue', { value: free === null ? '—' : displayAmount(free), asset: spend })}
            </span>
          }
        />
        <QuickKeys
          label={t('Amount')}
          keys={[
            buying ? { id: '100', label: '100', onPress: () => type('100') } : null,
            buying ? { id: '250', label: '250', onPress: () => type('250') } : null,
            free !== null && !empty ? { id: 'half', label: t('Half'), onPress: () => quick(2n) } : null,
            free !== null && !empty ? { id: 'max', label: t('Max'), onPress: () => quick(1n) } : null,
          ]}
        />
        <div className="app-box">
          <ul className="app-rows app-route">
            <li>
              <PickRow
                testId="buy-row"
                nameTestId="coin-row"
                lead={<CoinMark asset={pair.base} />}
                sub={buying ? t('Coin row buy') : t('Coin row sell')}
                name={pair.base}
                end={<CoinPrice symbol={pair.symbol} quote={pair.quote} />}
                label={pairs.length > 1 ? t('Change coin') : undefined}
                onPress={pairs.length > 1 ? () => setPicking(true) : undefined}
              />
            </li>
            <li>
              <Row
                lead={<Icon name="money" />}
                sub={buying ? t('Pay with') : t('Receive in')}
                name={t('{asset} balance', { asset: PAY })}
                value={freeOf(balances, PAY) === null ? '—' : displayAmount(freeOf(balances, PAY))}
                note={t('Available word')}
              />
            </li>
          </ul>
          <SheetLines
            marks={{ 'data-testid': 'cost-block' }}
            lines={[
              { label: t('Fee'), value: buying ? t('Fee at review buy') : t('Fee at review sell'), line: 'fee' },
              { label: t('Price protection'), value: t('Protection at review'), line: 'protection' },
            ]}
          />
        </div>
        {paused ? (
          <SheetNotice role="alert" testId="cvt-paused" marks={{ 'data-code': 'trade.convert_disabled' }} title={vt('Paused title')}>
            {vt('Paused body')}
          </SheetNotice>
        ) : null}
        {conversion.quote.state === 'refused' ? (
          <SheetNotice role="alert" testId="cvt-quote-refused">
            {vt('Price refused', { detail: conversion.quote.detail })}
          </SheetNotice>
        ) : null}
        {conversion.message && !conversion.reviewing ? (
          <SheetNotice role="alert" testId="cvt-message">
            {conversion.message}
          </SheetNotice>
        ) : null}
        <AmountPad label={t('Keypad')} deleteLabel={t('Delete')} onKey={(next) => type(next(amount))} />
        <Door href={`/trade/spot/${encodeURIComponent(pair.symbol)}`}>{t('More order types on the desk')}</Door>
      </SheetBody>
      {empty ? (
        <SheetFootEnd
          what={
            <What
              label={buying ? t('Add to buy', { asset: PAY }) : t('Nothing to sell yet')}
              value={buying ? t('From your wallet') : t('Buy {coin} first', { coin: pair.base })}
            />
          }
        >
          {buying ? (
            <Key variant="lime" onClick={() => setDeposit(true)}>
              {vt('Deposit asset', { asset: PAY })}
            </Key>
          ) : null}
        </SheetFootEnd>
      ) : (
        <SheetFootEnd
          what={
            <What
              label={buying ? t('All-in cost') : t('You sell')}
              value={typed !== null && typed > 0n ? `${displayAmount(amount)} ${spend}` : '—'}
            />
          }
        >
          <Key variant="lime" disabled={!ready || asking} aria-busy={asking || undefined} onClick={() => void review()}>
            {asking
              ? t('Checking')
              : !ready && (typed === null || typed === 0n)
                ? t('Enter an amount')
                : buying
                  ? t('Review buy')
                  : t('Review sell')}
          </Key>
        </SheetFootEnd>
      )}
      {conversion.reviewing && conversion.shown ? (
        <VenueReview conversion={conversion} side={side} coin={pair.base} paused={paused} onRefresh={() => void review()} />
      ) : null}
      {picking ? (
        <AssetPicker
          open={picking}
          onOpenChange={setPicking}
          title={t('Choose a coin')}
          searchLabel={t('Search coins')}
          noMatch={(query) => t('No coin matches', { query })}
          items={pairs.map((p) => ({ asset: p.base, name: null, note: p.symbol }))}
          selected={pair.base}
          onPick={(next) => {
            setBase(next);
            setAmount('');
            conversion.reset();
            setPicking(false);
          }}
        />
      ) : null}
      {deposit ? <DepositDialog route={status.deposit ?? null} test={status.test} onClose={() => setDeposit(false)} /> : null}
    </>,
  );
}

function TestTag({ test }: { test: boolean }) {
  return test ? <Tag test>TEST</Tag> : null;
}

function CoinPrice({ symbol, quote }: { symbol: string; quote: string }) {
  const { t } = buyCopy.useCopy();
  const venue = useVenueApi();
  const read = usePolled((signal) => venue.bestPrices(symbol, signal), `buy-venue-price:${symbol}`, POLL_MS);
  const ask = read.data?.value.ask ?? null;
  return (
    <>
      <span className="app-row__value app-num" data-testid="price">
        {ask === null ? '—' : displayAmount(ask)}
      </span>
      <span className="app-row__note">{ask === null ? t('Price unknown') : t('Per coin in', { quote })}</span>
    </>
  );
}

function VenueReview({
  conversion,
  side,
  coin,
  paused,
  onRefresh,
}: {
  conversion: VenueConversion;
  side: Side;
  coin: string;
  paused: boolean;
  onRefresh: () => void;
}) {
  const { t } = buyCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const q = conversion.shown!;
  const buying = side === 'buy';
  const busy = conversion.busy;
  const time = useTimeText();
  const close = () => {
    if (!busy) conversion.setReviewing(false);
  };
  const get = q.fill.known
    ? buying
      ? `${displayAmount(q.fill.amount)} ${q.to}`
      : q.fill.averagePrice === null
        ? t('Not known')
        : `${displayAmount(formatAmount((parseAmount(q.fill.amount) * parseAmount(q.fill.averagePrice)) / 10n ** 18n))} ${q.to}`
    : t('Not known');
  return (
    <SheetDialog
      alert
      testId="cvt-review"
      title={buying ? t('Review your buy') : t('Review your sell')}
      description={buying ? t('Review hint') : t('Review hint sell')}
      back={{ label: t('Cancel'), onPress: close }}
      onClose={close}
      foot={
        conversion.stale ? (
          <Key variant="lime" wide="money-last-step" disabled={conversion.quote.state === 'asking'} onClick={onRefresh}>
            {vt('Get a fresh price')}
          </Key>
        ) : (
          <Key
            variant="lime"
            wide="money-last-step"
            disabled={busy || paused}
            aria-busy={busy || undefined}
            onClick={() => void conversion.convertNow(paused)}
          >
            {busy ? t('Sending') : buying ? t('Confirm buy') : t('Confirm sell')}
          </Key>
        )
      }
    >
      <div className="app-box" data-testid="dlg-breakdown" data-quote-id={q.quoteId}>
        <SheetLines
          lines={[
            buying
              ? { label: t('You pay about'), value: `${displayAmount(q.spend)} ${q.from}`, testId: 'review-pay', line: 'spend' }
              : { label: t('You sell'), value: `${displayAmount(q.size)} ${q.from}`, testId: 'review-pay', line: 'spend' },
            { label: t('You get about'), value: get, testId: 'review-get', total: true, line: 'get-about' },
            {
              label: t('Price'),
              value: t('Price per coin', { price: `${displayAmount(q.bestPrice.price)} ${PAY}`, coin }),
              line: 'best-price',
            },
            {
              label: t('Fee'),
              value: q.venueFee.known ? `${displayAmount(q.venueFee.amount)} ${q.venueFee.asset}` : t('Not known'),
              line: 'venue-fee',
            },
            {
              label: t('Our fee'),
              value:
                q.builderFee.kind === 'none'
                  ? t('Ours none on a buy')
                  : `${q.builderFee.amount.known ? displayAmount(q.builderFee.amount.value) : t('Not known')} ${PAY}`,
              line: 'builder-fee',
            },
            {
              label: t('Price protection'),
              value: buying
                ? t('Protection buy', { price: `${displayAmount(q.limitPrice)} ${PAY}` })
                : t('Protection sell', { price: `${displayAmount(q.limitPrice)} ${PAY}` }),
              testId: 'review-protection',
              line: 'slippage',
            },
            { label: buying ? t('Pay with') : t('Receive in'), value: t('Trading account balance', { asset: PAY }) },
            { label: vt('Fresh until'), value: time(q.freshUntil), line: 'fresh-until' },
          ]}
        />
      </div>
      {conversion.stale ? (
        <SheetNotice role="alert" testId="dlg-stale" title={vt('Stale title')}>
          {vt('Stale body')}
        </SheetNotice>
      ) : null}
      {conversion.message ? (
        <SheetNotice role="alert" testId="dlg-error">
          {conversion.message}
        </SheetNotice>
      ) : null}
    </SheetDialog>
  );
}

function useTimeText(): (iso: string) => string {
  const { timeZone } = usePreferences();
  return (iso) => stamp(iso, timeZone, undefined, true);
}

function WaitingResult({ conversion }: { conversion: VenueConversion }) {
  const { t } = buyCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const unknown = conversion.unknown!;
  return (
    <div className="app-tradesheet__flow" role="alert" data-testid="cvt-unknown" data-client-id={unknown.venueClientOrderId}>
      <SheetHead title={t('Trade')} />
      <SheetBody>
        <div className="app-receipt">
          <span className="app-receipt__mark" aria-hidden="true">
            <Icon name="clock" />
          </span>
          <h3 className="app-title">{t('Still working title')}</h3>
          <StatusWord tone="live">{t('Checking with the venue')}</StatusWord>
          <p className="app-label app-t2">{vt('Unknown body')}</p>
        </div>
        {conversion.checkNote ? <SheetLine role="status">{conversion.checkNote}</SheetLine> : null}
        <Door href={ACTIVITY_HREF}>{t('Open in Activity')}</Door>
      </SheetBody>
      <div className="app-sheet__foot">
        <Key variant="grey" wide="receipt-back" disabled={conversion.busy} onClick={() => void conversion.checkAgain()}>
          {conversion.busy ? t('Checking order') : t('Check order')}
        </Key>
      </div>
    </div>
  );
}

function VenueReceipt({
  owner,
  done,
  coin,
  side,
  onDone,
}: {
  owner: string;
  done: { actionKey: string };
  coin: string;
  side: Side;
  onDone: () => void;
}) {
  const { t } = buyCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const convert = useConvertApi();
  const time = useTimeText();
  const read = usePolled((signal) => convert.history(owner, signal), `buy-receipt:${done.actionKey}`, 2_000);
  const c: Conversion | null = read.data?.conversions.find((x) => x.actionKey === done.actionKey) ?? null;
  const reading = !c || (c.fills === 0 && c.state !== 'not_filled');
  const none = c !== null && c.fills === 0 && !reading;
  const got = c ? (side === 'buy' ? c.received : c.paid) : null;
  return (
    <div
      className="app-tradesheet__flow"
      role="status"
      data-testid="receipt"
      data-status={reading ? 'reading' : none ? 'none' : (c?.state ?? '')}
    >
      <SheetHead title={t('Receipt')} />
      <SheetBody>
        <div className="app-receipt">
          <span className="app-receipt__mark" aria-hidden="true">
            <Icon name={none ? 'close' : reading ? 'clock' : 'check'} />
          </span>
          <h3 data-testid="buy-receipt__title" className="app-title">
            {reading
              ? vt('Receipt reading')
              : none
                ? t('Not filled title')
                : side === 'buy'
                  ? t('You bought {amount} {coin}', { amount: displayAmount(got!.amount), coin })
                  : t('You sold {amount} {coin}', { amount: displayAmount(got!.amount), coin })}
          </h3>
          {none ? <p className="app-label app-t2">{t('Not filled body')}</p> : null}
        </div>
        {c && !reading && !none ? (
          <div className="app-box" data-testid="cvt-receipt" data-state={c.state} data-client-id={c.venueClientOrderId ?? ''}>
            <SheetLines
              lines={[
                { label: t('Paid'), value: `${displayAmount(c.paid.amount)} ${c.paid.asset}`, testId: 'receipt-cost', line: 'paid' },
                { label: t('Received'), value: `${displayAmount(c.received.amount)} ${c.received.asset}`, line: 'received' },
                {
                  label: t('Fee'),
                  value: c.venueFee ? `${displayAmount(c.venueFee.amount)} ${c.venueFee.asset}` : t('Not known'),
                  testId: 'receipt-fee',
                  line: 'venue-fee',
                },
                c.builderFee
                  ? { label: t('Our fee'), value: `${displayAmount(c.builderFee.amount)} ${c.builderFee.asset}`, line: 'builder-fee' }
                  : null,
                { label: vt('Venue order'), value: <span className="app-mono">{c.venueClientOrderId ?? '—'}</span>, line: 'client-id' },
                { label: t('Time'), value: c.filledAt ? time(c.filledAt) : '—', line: 'time' },
              ]}
            />
          </div>
        ) : null}
        <Door href={ACTIVITY_HREF}>{t('View in Activity')}</Door>
      </SheetBody>
      <div className="app-sheet__foot">
        <Key variant="grey" wide="receipt-back" onClick={onDone}>
          {none ? t('Try again') : t('Done')}
        </Key>
      </div>
    </div>
  );
}

function VenueLists({ owner, status, pairs }: { owner: string; status: VenueUp; pairs: readonly ConvertPair[] }) {
  const { t } = buyCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const convert = useConvertApi();
  const venue = useVenueApi();
  const time = useTimeText();
  const orders = usePolled((signal) => venue.openOrders(owner, signal), `buy-venue-orders:${owner}`, POLL_MS);
  const balances = usePolled((signal) => venue.balances(owner, signal), `buy-venue-balances:${owner}`, POLL_MS);
  const history = usePolled((signal) => convert.history(owner, signal), `buy-venue-history:${owner}`, POLL_MS);
  const open: readonly VenueOrder[] | null = orders.data?.value ?? null;
  const spot = new Set(pairs.map((p) => p.symbol));
  const mine = open?.filter((o) => spot.has(o.symbol)) ?? null;
  const conversions = history.data?.conversions ?? null;
  const settled = conversions?.filter((c) => c.state !== 'resting') ?? null;
  const resting = conversions?.filter((c) => c.state === 'resting') ?? null;
  const held = balances.data?.value ?? null;
  const usdc = held?.find((b) => b.asset === PAY) ?? null;
  const failed = (read: { failure: unknown; reload: () => void }) => (
    <SheetState kind="error" title={t('Couldn’t load orders')} onRetry={read.reload} retryLabel={t('Retry')} />
  );
  return (
    <>
      <Panel
        title={t('Your orders')}
        count={t('Open first')}
        action={<PanelLink href={ACTIVITY_HREF}>{t('Open in Activity')}</PanelLink>}
        label={t('Your orders')}
      >
        <div data-testid="buy-venue-orders">
          {mine === null ? (
            orders.failure ? (
              failed(orders)
            ) : (
              <SheetState kind="loading" rows={2} label={t('Your orders')} />
            )
          ) : mine.length === 0 ? (
            <PLine>{t('Orders empty body')}</PLine>
          ) : (
            <Table
              label={t('Your orders')}
              columns={[
                { id: 'market', label: t('Market'), start: true },
                { id: 'side', label: t('Side'), start: true },
                { id: 'amount', label: t('Amount') },
                { id: 'filled', label: t('Filled') },
                { id: 'status', label: t('Status') },
              ]}
              rows={mine.map((o) => ({
                id: o.venueClientOrderId ?? o.venueOrderId ?? `${o.symbol}:${o.price}`,
                cells: {
                  market: o.symbol,
                  side: o.side === 'buy' ? t('Buy') : t('Sell'),
                  amount: `${displayAmount(o.amount)} @ ${displayAmount(o.price)}`,
                  filled: displayAmount(o.filled),
                  status: <StatusWord tone="live">{t('Status open')}</StatusWord>,
                },
              }))}
            />
          )}
        </div>
      </Panel>
      <Panel title={t('Trading account')} count={PAY} action={status.test ? <Tag test>TEST</Tag> : undefined} label={t('Trading account')}>
        {held === null ? (
          balances.failure ? (
            failed(balances)
          ) : (
            <SheetState kind="loading" rows={2} label={t('Trading account')} />
          )
        ) : (
          <SheetLines
            marks={{ 'data-testid': 'buy-venue-account' }}
            lines={[
              { label: t('Available to trade'), value: displayAmount(usdc?.free ?? '0'), line: 'free' },
              {
                label: t('Set aside for open orders'),
                value: displayAmount(usdc?.lockedBy?.inOrders ?? usdc?.locked ?? '0'),
                line: 'locked',
              },
            ]}
          />
        )}
      </Panel>
      <Panel title={vt('Recent conversions')} label={vt('Recent conversions')}>
        <div data-testid="cvt-recent">
          {settled === null ? (
            history.failure ? (
              <SheetState kind="error" title={vt('Recent unread')} onRetry={history.reload} retryLabel={t('Retry')} />
            ) : (
              <SheetState kind="loading" rows={2} label={vt('Recent conversions')} />
            )
          ) : settled.length === 0 ? (
            <PLine>{vt('Recent empty body')}</PLine>
          ) : (
            <Rows label={vt('Recent conversions')}>
              {settled.slice(0, 5).map((c) => (
                <li key={c.actionKey} data-testid="cvt-recent-row" data-state={c.state}>
                  <Row
                    lead={<DrawnIcon name="flip" />}
                    name={t('You paid {amount}', { amount: `${displayAmount(c.paid.amount)} ${c.paid.asset}` })}
                    sub={time(c.filledAt ?? c.acceptedAt)}
                    value={`${displayAmount(c.received.amount)} ${c.received.asset}`}
                    note={vt(`state_${c.state}` as 'state_filled')}
                  />
                </li>
              ))}
            </Rows>
          )}
        </div>
      </Panel>
      <Panel title={t('Waiting limit converts')} label={t('Waiting limit converts')}>
        {resting === null ? null : resting.length === 0 ? (
          <PLine>{t('No limit converts waiting')}</PLine>
        ) : (
          <Rows label={t('Waiting limit converts')}>
            {resting.map((c) => (
              <li key={c.actionKey}>
                <Row
                  lead={<Icon name="clock" />}
                  name={t('Convert {amount} to {to}', { amount: `${displayAmount(c.paid.amount)} ${c.paid.asset}`, to: c.to })}
                  sub={t('When the price reaches {price}', { price: displayAmount(c.limitPrice) })}
                />
              </li>
            ))}
          </Rows>
        )}
      </Panel>
    </>
  );
}

function DeskDoor() {
  const { t } = buyCopy.useCopy();
  return (
    <Panel label={t('More order types')}>
      <Row
        size="one"
        lead={<Icon name="trade" />}
        name={t('More order types')}
        trailing={<span className="app-door">{t('Open the desk')}</span>}
        href="/trade"
        chevron
      />
    </Panel>
  );
}
