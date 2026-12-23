import type { ReactNode } from 'react';
import { Coin, Door, Icon, Key, PanelLink, Row, StatusWord } from '@intafaced/ui/app';
import { marketName, num } from '../../../../data';
import { formatAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { clockTime } from '../../../../shared/time';
import { usePolled } from '../../../protocol';
import type { Conversion, ConvertQuote } from '../../venue-convert-api';
import { word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { venueConvertCopy } from '../convert/venue-convert-copy';
import { useConvertApi, type VenueConversion } from '../convert/venue-conversion';
import { asWritten, useOwnFigures, type OwnFigure } from '../own-figures';
import { SheetLine, SheetLines, SheetNotice, type SheetLine as Line } from '../sheet-parts';
import { venueTradeCopy, type TradeCopy } from './copy';
import { CoinWords, Grey, HeroAmount, inUnit, Reference, useStamp } from './figures';
import { cutTo, freeOf, netOf, over, PAY, units } from './math';
import { outlayOf } from './fill';
import type { Trade } from './use-trade';
import { PricesAway } from '../../venue/PricesAway';

export const ACTIVITY_HREF = '/money/activity?tab=all';
const RECEIPT_POLL_MS = 2_000;

export type StepParts = { body: ReactNode; foot: ReactNode };

const fees = (q: ConvertQuote, t: TradeCopy): { venue: string; ours: string } => ({
  venue: q.venueFee.known ? inUnit(q.venueFee.amount, q.venueFee.asset) : t('Not known'),
  ours:
    q.builderFee.kind === 'none'
      ? t('None on a buy')
      : q.builderFee.amount.known
        ? inUnit(q.builderFee.amount.value, q.to)
        : t('Not known'),
});

export function useReviewStep(trade: Trade, onWallet: () => void): StepParts {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const time = useStamp();
  const { conversion, paused, tab } = trade;
  const q = conversion.priced;
  if (!q) return { body: null, foot: null };
  const { busy, stale } = conversion;
  const asking = conversion.quote.state === 'asking';
  const sessionIssue = stale || asking ? null : conversion.sessionIssue;
  const buying = q.side === 'buy';
  const base = buying ? q.to : q.from;
  const quoteAsset = buying ? (q.cashLeg?.coin ?? q.from) : q.to;
  const coin = marketName(base);
  const converting = tab === 'convert';
  const net = netOf(q);
  const get = net === null ? t('Not known') : inUnit(net, q.to);
  const fee = fees(q, t);
  const remainder = outlayOf(q)?.stays ?? null;
  const slippage = vt('Slippage value', { price: num.exact(q.limitPrice), quote: quoteAsset, bps: q.slippageBps });
  const lines: (Line | null)[] = converting
    ? [
        { label: t('You pay'), value: inUnit(q.spend, q.from), line: 'spend', testId: 'review-pay' },
        { label: t('You get about'), value: get, line: 'get-about', testId: 'review-get' },
        q.cashLeg
          ? {
              label: vt('Cash leg'),
              value: vt('Cash leg value', {
                spend: num.exact(q.spend),
                cash: q.cashLeg.cash,
                coin: num.exact(q.cashLeg.coinSpend),
                coinAsset: q.cashLeg.coin,
                rate: num.exact(q.cashLeg.rate),
              }),
              line: 'cash-leg',
            }
          : null,
        q.cashLeg
          ? {
              label: vt('Coin leg'),
              value: vt('Coin leg value', { coin: num.exact(q.cashLeg.coinSpend), coinAsset: q.cashLeg.coin, to: coin }),
              line: 'coin-leg',
            }
          : null,
        {
          label: t('Rate'),
          value: vt('Best price value', { base: coin, price: num.exact(q.bestPrice.price), quote: quoteAsset }),
          line: 'best-price',
        },
        { label: t('Price protection'), value: slippage, line: 'slippage', testId: 'review-protection' },
        buying ? { label: t('Most it can cost'), value: inUnit(q.maxCost, quoteAsset), line: 'max-cost' } : null,
        { label: t('Fee'), value: fee.venue, line: 'venue-fee' },
        { label: t('Our fee'), value: fee.ours, line: 'builder-fee' },
        { label: t('From'), value: q.cashLeg ? t('Your bank account') : t('Trading account') },
      ]
    : [
        {
          label: buying ? t('Maximum order value') : t('You sell'),
          value: buying ? inUnit(q.maxCost, quoteAsset) : inUnit(q.size, q.from),
          line: 'spend',
          testId: 'review-pay',
        },
        {
          label: t('You get about'),
          value: buying && net !== null ? t('After the fee', { value: get }) : get,
          line: 'get-about',
          testId: 'review-get',
        },
        {
          label: t('Price'),
          value: t('Price per coin', { price: num.exactPrice(q.bestPrice.price), coin }),
          line: 'best-price',
        },
        { label: t('Fee'), value: fee.venue, line: 'venue-fee' },
        { label: t('Our fee'), value: fee.ours, line: 'builder-fee' },
        {
          label: t('Price protection'),
          value: t(buying ? 'Protection buy' : 'Protection sell', { price: num.exactPrice(q.limitPrice) }),
          line: 'slippage',
          testId: 'review-protection',
        },
        { label: buying ? t('Pay with') : t('Receive in'), value: t('Trading account balance', { asset: PAY }) },
      ];
  const body = (
    <div className="app-stack" data-testid="cvt-review">
      <div className="app-box" data-testid="dlg-breakdown" data-quote-id={q.quoteId}>
        {converting ? null : (
          <ul className="app-rows app-route">
            <li>
              <Row
                lead={<Coin asset={base} />}
                sub={t(buying ? 'Buy on {market}' : 'Sell on {market}', { market: `${coin}/${marketName(quoteAsset)}` })}
                name={<CoinWords asset={base} />}
                value={num.exactPrice(q.bestPrice.price)}
                note={<Grey>{t('per {coin}', { coin })}</Grey>}
              />
            </li>
          </ul>
        )}
        <SheetLines lines={[...lines, { label: vt('Fresh until'), value: time(q.freshUntil, true), line: 'fresh-until' }]} />
      </div>
      {remainder !== null ? (
        <SheetLine testId="review-rounding">
          {trade.pair?.base === q.to && trade.pair.quote === q.from
            ? t('Order steps', { step: inUnit(trade.pair.lotSize, q.to) }) + ' '
            : null}
          {t('Rounded order', {
            size: inUnit(q.size, q.to),
            budget: inUnit(q.spend, q.from),
            remainder: inUnit(remainder, q.from),
          })}
        </SheetLine>
      ) : null}
      <SheetLine testId="cvt-no-hold">{vt('No hold')}</SheetLine>
      {sessionIssue ? null : <SheetLine>{t(converting ? 'Check convert' : buying ? 'Check buy' : 'Check sell')}</SheetLine>}
      {stale ? (
        <SheetNotice role="alert" testId="dlg-stale" title={vt('Stale title')}>
          {vt('Stale body')}
        </SheetNotice>
      ) : null}
      {sessionIssue ? (
        <SheetNotice role="alert" testId="dlg-error">
          {sessionIssue}
        </SheetNotice>
      ) : conversion.message ? (
        <SheetNotice role="alert" testId="dlg-error" keys={<PanelLink onPress={onWallet}>{t('Open wallet and session')}</PanelLink>}>
          {conversion.message}
        </SheetNotice>
      ) : null}
    </div>
  );
  const foot = (
    <div className="app-sheet__foot">
      <PricesAway away={trade.away} />
      {stale || asking ? (
        <Key variant="lime" wide="money-last-step" disabled={asking} aria-busy={asking || undefined} onClick={() => void trade.reprice()}>
          {asking ? t('Getting a price') : vt('Get a fresh price')}
        </Key>
      ) : sessionIssue ? (
        <Key variant="lime" wide="money-last-step" onClick={onWallet}>
          {t('Open wallet and session')}
        </Key>
      ) : (
        <Key
          variant="lime"
          wide="money-last-step"
          disabled={busy || paused || trade.away !== null}
          aria-busy={busy || undefined}
          onClick={() => void conversion.convertNow(paused)}
        >
          {busy ? t('Sending') : t(converting ? 'Convert now' : buying ? 'Confirm buy' : 'Confirm sell')}
        </Key>
      )}
    </div>
  );
  return { body, foot };
}

export function LinkedLegs({ legs, testId, own = asWritten }: { legs: NonNullable<Conversion['legs']>; testId: string; own?: OwnFigure }) {
  const { t } = venueConvertCopy.useCopy();
  const cash = 'unread' in legs.cash ? null : legs.cash;
  return (
    <ol className="app-rows" data-testid={testId}>
      <li data-leg="cash" data-state={cash?.state ?? 'unread'} data-key={cash?.legKey ?? ''}>
        <SheetLine>
          {cash
            ? t(cash.state === 'delivered' ? 'Leg cash done' : 'Leg cash sending', {
                paid: own(num.exact(cash.paid)),
                cash: cash.cash,
                delivered: own(num.exact(cash.delivered)),
                coin: cash.coin,
              })
            : t('Leg cash unread')}
        </SheetLine>
      </li>
      <li data-leg="venue" data-state={legs.venue?.state ?? 'not_signed'}>
        <SheetLine>
          {legs.venue
            ? t('Leg venue done', {
                paid: own(num.exact(legs.venue.paid.amount)),
                paidAsset: legs.venue.paid.asset,
                received: own(num.exact(legs.venue.received.amount)),
                receivedAsset: marketName(legs.venue.received.asset),
              })
            : t('Leg venue none', { coin: cash?.coin ?? '' })}
        </SheetLine>
      </li>
    </ol>
  );
}

function Outcome({
  icon,
  title,
  hero,
  state,
  children,
}: {
  icon: 'check' | 'close' | 'clock';
  title: ReactNode;
  hero?: ReactNode;
  state: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="app-receipt">
      <span className="app-receipt__mark" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <h3 className="app-title">{title}</h3>
      {hero}
      {state}
      {children !== undefined ? <p className="app-label app-t2">{children}</p> : null}
    </div>
  );
}

const orderWords = (side: 'buy' | 'sell', from: string, to: string, amount: string, t: TradeCopy): string =>
  side === 'buy'
    ? t('Order buy', { coin: marketName(to), amount: inUnit(amount, from) })
    : t('Order sell', { amount: inUnit(amount, from) });

const foot = (label: string, onPress: () => void, busy = false) => (
  <div className="app-sheet__foot">
    <Key variant="grey" wide="receipt-back" disabled={busy} aria-busy={busy || undefined} onClick={onPress}>
      {label}
    </Key>
  </div>
);

function Failed({
  testId,
  marks,
  at,
  why,
  order,
  bound,
  balance,
  cashStep,
}: {
  testId: string;
  marks?: Record<`data-${string}`, string>;
  at: string | null;
  why: string;
  order: string | null;
  bound: { side: 'buy' | 'sell'; price: string; coin: string } | null;
  balance: string | null;
  cashStep: string | null;
}) {
  const { t } = venueTradeCopy.useCopy();
  const { timeZone } = usePreferences();
  return (
    <div className="app-stack" role="alert" data-testid={testId} {...marks}>
      <Outcome
        icon="close"
        title={t('Order not filled')}
        state={at ? <StatusWord>{t('Not filled, {time}', { time: clockTime(Date.parse(at), timeZone) })}</StatusWord> : null}
      >
        {cashStep ?? t('Nothing changed')}
      </Outcome>
      <div className="app-box">
        <SheetLines
          lines={[
            order ? { label: t('Order'), value: order, line: 'order' } : null,
            { label: t('Why'), value: why, line: 'why' },
            bound
              ? {
                  label: t(bound.side === 'buy' ? 'Most you could pay' : 'Least you could get'),
                  value: t('Price per coin', { price: num.exactPrice(bound.price), coin: bound.coin }),
                  line: 'bound',
                }
              : null,
            balance ? { label: t('Your balance'), value: balance, line: 'balance' } : null,
          ]}
        />
      </div>
      <Door href={ACTIVITY_HREF}>{t('Open in Activity')}</Door>
    </div>
  );
}

export function useNotFilledStep(trade: Trade): StepParts {
  const { t } = venueTradeCopy.useCopy();
  const { own } = useOwnFigures();
  const refused = trade.conversion.notFilled;
  if (!refused) return { body: null, foot: null };
  const q = refused.quote;
  const { sent } = refused;
  const free = q && !q.cashLeg ? freeOf(trade.balances, q.from) : null;
  return {
    body: (
      <Failed
        testId="cvt-message"
        at={refused.at}
        why={refused.detail}
        order={q ? orderWords(q.side, q.from, q.to, q.spend, t) : sent ? orderWords(sent.side, sent.from, sent.to, sent.amount, t) : null}
        bound={q ? { side: q.side, price: q.limitPrice, coin: marketName(q.side === 'buy' ? q.to : q.from) } : null}
        balance={q && free !== null ? inUnit(free, q.from, own) : null}
        cashStep={refused.coinKept ? t('Coin kept', { coin: marketName(refused.coinKept) }) : null}
      />
    ),
    foot: foot(t('Try again'), trade.restart),
  };
}

export function useReceiptStep(trade: Trade, owner: string, onDone: () => void): StepParts {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const { own } = useOwnFigures();
  const { timeZone } = usePreferences();
  const time = useStamp();
  const convert = useConvertApi();
  const done = trade.conversion.done;
  const read = usePolled(
    (signal) => (done ? convert.history(owner, signal) : Promise.resolve(null)),
    `cvt-receipt:${done?.actionKey ?? ''}`,
    RECEIPT_POLL_MS,
  );
  const c = read.data?.conversions.find((x) => x.actionKey === done?.actionKey) ?? null;
  if (!c || (c.fills === 0 && c.state !== 'not_filled'))
    return {
      body: (
        <div role="status" data-testid="cvt-receipt-wait">
          <Outcome icon="clock" title={t('Reading the fill')} state={<StatusWord tone="live">{t('Checking with the venue')}</StatusWord>}>
            {read.failure ? t('Fill unread') : undefined}
          </Outcome>
          <Door href={ACTIVITY_HREF}>{t('Open in Activity')}</Door>
        </div>
      ),
      foot: foot(t('Done'), onDone),
    };
  const buying = c.side === 'buy';
  const coin = marketName(buying ? c.to : c.from);
  if (c.fills === 0) {
    const asked = trade.conversion.priced;
    const free = c.legs ? null : freeOf(trade.balances, c.from);
    const cashLeg = c.legs?.cash;
    const cashStep = !cashLeg ? null : 'coin' in cashLeg ? t('Coin kept', { coin: marketName(cashLeg.coin) }) : vt('Leg cash unread');
    return {
      body: (
        <Failed
          testId="cvt-receipt"
          marks={{ 'data-state': c.state, 'data-client-id': c.venueClientOrderId ?? '' }}
          at={c.acceptedAt}
          why={t('Why protection')}
          order={asked ? orderWords(c.side, c.from, c.to, asked.spend, t) : null}
          bound={{ side: c.side, price: c.limitPrice, coin }}
          balance={free === null ? null : inUnit(free, c.from, own)}
          cashStep={cashStep}
        />
      ),
      foot: foot(t('Try again'), trade.restart),
    };
  }
  const converting = trade.tab === 'convert';
  const at = c.filledAt ? clockTime(Date.parse(c.filledAt), timeZone) : '—';
  const paid = c.legs?.venue?.paid ?? c.paid;
  const got = c.legs?.venue?.received ?? c.received;
  const worked = buying ? over(units(paid.amount) ?? 0n, units(got.amount) ?? 0n) : over(units(got.amount) ?? 0n, units(paid.amount) ?? 0n);
  const average = done?.order?.averagePrice ?? (worked === null ? null : cutTo(formatAmount(worked), 8));
  const quoteAsset = marketName(buying ? paid.asset : got.asset);
  return {
    body: (
      <div className="app-stack" role="status" data-testid="cvt-receipt" data-state={c.state} data-client-id={c.venueClientOrderId ?? ''}>
        <Outcome
          icon="check"
          title={
            converting
              ? t('Converted {from} to {to}', { from: marketName(c.from), to: marketName(c.to) })
              : t(buying ? 'You bought' : 'You sold', { amount: buying ? inUnit(c.received.amount, c.to) : inUnit(c.paid.amount, c.from) })
          }
          hero={<HeroAmount value={c.received.amount} asset={c.received.asset} />}
          state={
            <StatusWord tone="done">
              {t(c.state === 'partially_filled' ? 'Partly filled, {time}' : 'Filled, {time}', { time: at })}
            </StatusWord>
          }
        />
        {c.legs ? <LinkedLegs legs={c.legs} testId="cvt-receipt-legs" /> : null}
        <div className="app-box">
          <SheetLines
            lines={[
              { label: t('Paid'), value: inUnit(c.paid.amount, c.paid.asset), line: 'paid' },
              { label: t('Received'), value: inUnit(c.received.amount, c.received.asset), line: 'received' },
              converting
                ? {
                    label: t('Rate'),
                    value: average === null ? '—' : t('Rate value', { base: coin, price: `${num.exactPrice(average)} ${quoteAsset}` }),
                    line: 'rate',
                  }
                : { label: t('Average price'), value: average === null ? '—' : num.exactPrice(average), line: 'average' },
              {
                label: t('Fee'),
                value: c.venueFee ? inUnit(c.venueFee.amount, c.venueFee.asset) : t('Not known'),
                line: 'venue-fee',
              },
              {
                label: t('Our fee'),
                value: buying ? t('None') : c.builderFee ? inUnit(c.builderFee.amount, c.builderFee.asset) : t('Not known'),
                line: 'builder-fee',
              },
              { label: t('Reference'), value: <Reference id={c.venueClientOrderId} />, line: 'client-id' },
              { label: vt('Time'), value: c.filledAt ? time(c.filledAt, true) : '—', line: 'time' },
            ]}
          />
        </div>
        <Door href={ACTIVITY_HREF}>{t('View in Activity')}</Door>
        <Door href="/money">{t('Open Money')}</Door>
      </div>
    ),
    foot: foot(t('Done'), onDone),
  };
}

export function useWaitingStep(conversion: VenueConversion): StepParts {
  const { t } = venueTradeCopy.useCopy();
  const time = useStamp();
  const unknown = conversion.unknown;
  if (!unknown) return { body: null, foot: null };
  const { sent } = unknown;
  return {
    body: (
      <div className="app-stack" role="alert" data-testid="cvt-unknown" data-client-id={unknown.venueClientOrderId}>
        <Outcome icon="clock" title={t('Order waiting')} state={<StatusWord tone="live">{t('Checking with the venue')}</StatusWord>}>
          {t('Check Activity')}
        </Outcome>
        <div className="app-box">
          <SheetLines
            lines={[
              sent ? { label: t('Order'), value: orderWords(sent.side, sent.from, sent.to, sent.amount, t), line: 'order' } : null,
              sent ? { label: t('Sent'), value: time(sent.at, true), line: 'sent' } : null,
              { label: t('Client id'), value: <Reference id={unknown.venueClientOrderId} />, line: 'client-id' },
              { label: t('Your balance'), value: t('Balance until answered'), line: 'balance' },
            ]}
          />
        </div>
        {conversion.checkNote ? <SheetLine role="status">{conversion.checkNote}</SheetLine> : null}
        <Door href={ACTIVITY_HREF}>{t('Open in Activity')}</Door>
      </div>
    ),
    foot: foot(conversion.busy ? t('Checking') : t('Check order'), () => void conversion.checkAgain(), conversion.busy),
  };
}

export function useLimitStep(trade: Trade, onDone: () => void): StepParts {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const placed = trade.conversion.limitDone;
  if (!placed) return { body: null, foot: null };
  const order = placed.order;
  const quote = trade.pair?.quote ?? PAY;
  const resting = order?.status === 'open';
  return {
    body: (
      <div className="app-stack">
        <Outcome
          icon={order?.status === 'filled' ? 'check' : 'clock'}
          title={t(order?.status === 'filled' ? 'Limit filled title' : 'Limit placed')}
          state={null}
        />
        <SheetLine role="status" testId="cvt-limit-result" marks={{ 'data-client-id': placed.venueClientOrderId ?? '' }}>
          {!order
            ? t('Checking with the venue')
            : resting
              ? vt('Limit resting', {
                  side: order.side,
                  size: num.exact(order.amount),
                  base: marketName(trade.base),
                  price: num.exact(order.price),
                  quote,
                })
              : order.status === 'filled'
                ? vt('Limit filled', { price: num.exact(order.averagePrice ?? order.price), quote })
                : vt('Limit status', { status: word(v, 'status', order.status) })}
        </SheetLine>
        <Door href={ACTIVITY_HREF}>{t('Open in Activity')}</Door>
      </div>
    ),
    foot: foot(t('Done'), onDone),
  };
}
