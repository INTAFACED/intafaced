import type { ReactNode } from 'react';
import {
  ChipGroup,
  Coin,
  Door,
  Icon,
  Key,
  OnlyOn,
  PanelLink,
  Row,
  SheetFootEnd,
  StatusWord,
  TextKey,
  TextField,
  UnitField,
  What,
  useAppProduct,
} from '@intafaced/ui/app';
import { marketName, num } from '../../../../data';
import { formatAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { clockSeconds } from '../desk/time';
import { venueConvertCopy } from '../convert/venue-convert-copy';
import { typedDecimal } from '../kit-parts';
import { useOwnFigures } from '../own-figures';
import { AmountEntry, AmountPad, DrawnIcon, PickRow, QuickKeys, SheetLines, SheetNotice } from '../sheet-parts';
import { venueTradeCopy, type TradeCopy } from './copy';
import { CoinWords, Grey, inUnit } from './figures';
import { cents, PAY, shownAmount, units } from './math';
import { outlayOf } from './fill';
import type { Trade } from './use-trade';
import { PricesAway } from '../../venue/PricesAway';

export type OpenStep = (step: 'coin' | 'pay' | 'from' | 'to' | 'desk') => void;

function Change({ ratio }: { ratio: string | null | undefined }) {
  if (ratio == null) return <span className="app-row__note app-num">—</span>;
  const trend = num.trend(ratio);
  return (
    <span className={`app-row__note app-num${trend === 'gain' ? ' app-gain' : trend === 'loss' ? ' app-down' : ''}`}>
      {num.percent(ratio)}
    </span>
  );
}

export function useEntry({ trade, label, unit, note, t }: { trade: Trade; label: string; unit: string; note: ReactNode; t: TradeCopy }) {
  const phone = useAppProduct() === 'phone';
  const { own } = useOwnFigures();
  const type = (raw: string) => {
    const next = typedDecimal(raw, trade.places);
    if (next !== null) trade.type(next);
  };
  const warn = trade.short
    ? t('Not enough', { asset: trade.from, value: own(shownAmount(trade.free, trade.from)) })
    : trade.tooSmall
      ? t('Too small', { min: inUnit(trade.min ?? '0', trade.pair?.quote ?? PAY) })
      : null;
  const { move } = trade;
  const futures = trade.from === PAY && !trade.partner && trade.empty && move?.pending === null && (units(move.free) ?? 0n) > 0n;
  const elsewhere = futures ? (
    <span data-testid="cvt-in-futures">
      {t(trade.tab === 'convert' ? 'Futures holds it convert' : 'Futures holds it', { amount: `${own(cents(move.free))} ${PAY}` })}
    </span>
  ) : null;
  return {
    type,
    warn,
    elsewhere,
    field: (
      <div className="app-tradesheet__named">
        <AmountEntry
          label={label}
          unit={unit}
          value={trade.amount}
          pad={phone}
          onChange={type}
          onBlur={() => {
            if (trade.amount.endsWith('.')) trade.type(trade.amount.slice(0, -1));
          }}
          invalid={trade.short || trade.tooSmall}
          hint={warn ? <span data-testid={trade.short ? 'cvt-short' : 'cvt-too-small'}>{warn}</span> : undefined}
          hintRole={trade.short || trade.tooSmall ? 'alert' : undefined}
          note={warn ? undefined : (elsewhere ?? note)}
        />
      </div>
    ),
  };
}

export function Notices({ trade, t, onDesk }: { trade: Trade; t: TradeCopy; onDesk: () => void }) {
  const vt = venueConvertCopy.useCopy().t;
  const { conversion, pair, cap } = trade;
  const converting = trade.tab === 'convert';
  const { move } = trade;
  const moveSaid = move?.message ?? move?.review.problem ?? (move?.review.changed ? t('Move changed') : null);
  return (
    <>
      <PricesAway away={trade.away} />
      {trade.tooLarge && cap ? (
        <SheetNotice
          role="note"
          testId="cvt-too-large"
          title={converting ? t('Over limit convert title') : t('Over limit title')}
          keys={converting ? <PanelLink onPress={onDesk}>{t('Use the quote desk')}</PanelLink> : undefined}
        >
          {t(converting ? 'Over limit convert' : 'Over limit', { amount: `${num.exact(cap.amount)} ${cap.asset}` })}
        </SheetNotice>
      ) : null}
      {trade.paused && pair ? (
        <SheetNotice
          role="alert"
          testId="cvt-paused"
          marks={{ 'data-code': 'trade.convert_disabled' }}
          title={vt('Paused title')}
          keys={
            <Key variant="line" href={`/trade/spot/${encodeURIComponent(pair.symbol)}`}>
              {vt('Use Spot')}
            </Key>
          }
        >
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
      {trade.limitReview.problem ? (
        <SheetNotice role="alert" testId="cvt-limit-unread">
          {trade.limitReview.problem}
        </SheetNotice>
      ) : null}
      {moveSaid ? (
        <SheetNotice role="status" testId="move-message">
          {moveSaid}
        </SheetNotice>
      ) : null}
    </>
  );
}

function feeWords(trade: Trade, t: TradeCopy): string {
  const { quote, side } = trade;
  if (!quote) return t('Fee pending');
  const fee = quote.venueFee.known ? inUnit(quote.venueFee.amount, quote.venueFee.asset) : t('Not known');
  if (side === 'buy') return t('Fee none', { fee });
  const ours =
    quote.builderFee.kind === 'none'
      ? t('None')
      : quote.builderFee.amount.known
        ? inUnit(quote.builderFee.amount.value, quote.to)
        : t('Not known');
  return t('Fee ours', { fee, ours });
}

const protectionWords = (trade: Trade, t: TradeCopy): string => {
  const bound = trade.quote?.limitPrice ?? trade.bound;
  return bound === null
    ? t(trade.price === null ? 'No live price' : 'Protection not set')
    : t(trade.side === 'buy' ? 'Protection buy' : 'Protection sell', { price: num.exactPrice(bound) });
};

function StaysNote({ trade, t }: { trade: Trade; t: TradeCopy }) {
  const outlay = trade.ready && trade.quote ? outlayOf(trade.quote) : null;
  return outlay?.stays ? (
    <p className="tk-stays" data-testid="ticket-stays">
      {t('Stays unspent', { rest: inUnit(outlay.stays, outlay.asset), most: inUnit(outlay.most, outlay.asset) })}
    </p>
  ) : null;
}

export function Foot({ trade, t, onDeposit, children }: { trade: Trade; t: TradeCopy; onDeposit: () => void; children: ReactNode }) {
  const { own } = useOwnFigures();
  const { move, from, spend, free } = trade;
  if (from === PAY && !trade.partner && (trade.empty || trade.short) && free !== null) {
    const inside = units(move?.free) ?? 0n;
    const needed = spend === null ? inside : spend - (units(free) ?? 0n);
    const asked = move?.review.shown;
    if (move && asked)
      return (
        <SheetFootEnd
          what={<What label={t('Move leaves', { kept: `${cents(asked.left)} ${PAY}` })} value={`${num.exactPrice(asked.amount)} ${PAY}`} />}
        >
          <Key variant="quiet" onClick={move.review.close}>
            {t('Cancel move')}
          </Key>
          <Key variant="lime" data-testid="move-to-spot-confirm" disabled={!move.review.armed} onClick={() => void move.review.confirm()}>
            {t('Confirm move')}
          </Key>
        </SheetFootEnd>
      );
    if (move && (move.pending !== null || (inside > 0n && needed > 0n && needed <= inside)))
      return (
        <SheetFootEnd what={<What label={t('In your futures balance')} value={`${own(cents(move.free))} ${PAY}`} />}>
          <Key
            variant="lime"
            data-testid="move-to-spot"
            disabled={move.busy}
            aria-busy={move.busy || undefined}
            onClick={() => void trade.moveIn(formatAmount(needed))}
          >
            {move.busy
              ? t('Moving')
              : move.pending !== null
                ? t('Check the move')
                : t('Move asset', { amount: `${own(num.exactPrice(formatAmount(needed)))} ${PAY}` })}
          </Key>
        </SheetFootEnd>
      );
    return (
      <SheetFootEnd
        what={
          <What
            words
            label={t(trade.tab === 'convert' ? 'Add to convert' : 'Add to buy', { asset: PAY })}
            value={t('From wallet card bank')}
          />
        }
      >
        <Key variant="lime" onClick={onDeposit}>
          <Icon name="deposit" small />
          {t('Deposit asset', { asset: PAY })}
        </Key>
      </SheetFootEnd>
    );
  }
  if (trade.empty && !trade.partner)
    return (
      <SheetFootEnd
        what={
          <What
            words
            label={t(trade.tab === 'convert' ? 'Nothing to convert' : 'Nothing to sell')}
            value={t('Buy first', { coin: marketName(from) })}
          />
        }
      >
        {null}
      </SheetFootEnd>
    );
  return children;
}

export type FormParts = { body: ReactNode; foot: ReactNode };

export function useBuySellForm(trade: Trade, open: OpenStep, onDeposit: () => void, inline = false): FormParts {
  const { t } = venueTradeCopy.useCopy();
  const { hidden, own } = useOwnFigures();
  const { base, pair, conversion } = trade;
  const desk = useAppProduct() === 'desktop';
  const buying = trade.tab === 'buy';
  const coin = marketName(base);
  const unit = buying && !trade.byCoin ? PAY : coin;
  const typed = trade.typed !== null && trade.typed > 0n;
  const about = !typed
    ? null
    : trade.byCoin
      ? trade.spend === null
        ? null
        : `${cents(formatAmount(trade.spend))} ${PAY}`
      : trade.getAbout === null
        ? null
        : `${shownAmount(trade.getAbout, buying ? base : PAY)} ${buying ? coin : PAY}`;
  const held = own(trade.free === null ? '—' : num.coin(trade.free));
  const entry = useEntry({
    trade,
    label: t('Amount in {unit}', { unit }),
    unit,
    t,
    note: (
      <span data-testid="available">
        {buying ? t('Amount in {unit}', { unit }) : t('You have {value}', { value: `${held} ${coin}` })}
        {about ? ` · ${t('About {value}', { value: about })}` : null}
      </span>
    ),
  });
  const usdc = trade.balances?.find((b) => b.asset === PAY)?.free ?? (trade.balances ? '0' : null);
  const asking = conversion.quote.state === 'asking';
  const preset = (value: string) => ({ id: value, label: value, onPress: () => entry.type(value) });
  const half = hidden ? null : { id: 'half', label: t('Half'), onPress: () => trade.shareOf(2n) };
  const max = hidden ? null : { id: 'max', label: t('Max'), onPress: () => trade.shareOf(1n) };
  const body = (
    <>
      <div className={inline ? 'trace-amount' : 'app-tradesheet__entry'}>
        {inline ? (
          <div className="trace-budget">
            <TextField
              label={t('Amount in {unit}', { unit })}
              hideLabel
              inputMode="decimal"
              type="text"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              placeholder="0"
              value={trade.amount}
              bad={!!entry.warn}
              aria-invalid={!!entry.warn}
              onChange={(e) => entry.type(e.target.value)}
              onBlur={() => {
                if (trade.amount.endsWith('.')) trade.type(trade.amount.slice(0, -1));
              }}
            />
            <span>{unit}</span>
          </div>
        ) : (
          entry.field
        )}
        <QuickKeys
          label={t('Quick amounts')}
          keys={
            !buying
              ? [hidden ? null : { id: 'quarter', label: t('Quarter'), onPress: () => trade.shareOf(4n) }, half, max]
              : [
                  ...(trade.byCoin ? [preset('0.001'), preset('0.01')] : [preset('100'), preset('250')]),
                  half,
                  max,
                  {
                    id: 'unit',
                    label: t('Enter in {unit}', { unit: trade.byCoin ? PAY : coin }),
                    onPress: () => trade.setInCoin(!trade.byCoin),
                  },
                ]
          }
        />
      </div>
      {inline ? (
        <>
          {entry.warn ? (
            <span role="alert" data-testid={trade.short ? 'cvt-short' : 'cvt-too-small'}>
              {entry.warn}
            </span>
          ) : (
            entry.elsewhere
          )}
          <div className="portfolio-quote">
            {about && <span>{t('About {value}', { value: about })}</span>}
            <span>
              {t('Available')}{' '}
              <bdi>
                {buying ? own(num.exactPrice(trade.free)) : held} {buying ? PAY : coin}
              </bdi>
            </span>
            <span>
              {coin}{' '}
              <bdi>
                {num.exactPrice(trade.price)} {PAY}
              </bdi>
            </span>
          </div>
          <div className="portfolio-protection">
            <span>
              {t('Fee')} {feeWords(trade, t)}
            </span>
            <span>{protectionWords(trade, t)}</span>
          </div>
          <Notices trade={trade} t={t} onDesk={() => open('desk')} />
        </>
      ) : (
        <>
          <div className="app-box">
            <ul className="app-rows app-route">
              <li>
                <PickRow
                  testId="buy-row"
                  nameTestId="coin-row"
                  lead={<Coin asset={base} />}
                  sub={buying ? t('Buy') : t('Sell')}
                  name={<CoinWords asset={base} />}
                  end={
                    <>
                      <span className="app-row__value app-num" data-testid="price">
                        {trade.price === null ? '—' : num.price(trade.price)}
                      </span>
                      <Change ratio={pair ? trade.rows?.[pair.symbol]?.changePct : null} />
                    </>
                  }
                  label={t('Change coin')}
                  onPress={() => open('coin')}
                />
              </li>
              <li>
                <Row
                  lead={<Icon name="money" />}
                  sub={buying ? t('Pay with') : t('Receive in')}
                  name={t('{asset} balance', { asset: PAY })}
                  value={own(cents(usdc))}
                  note={<Grey>{t('Spot available')}</Grey>}
                  testId="pay-row"
                  onPress={() => open('pay')}
                  chevron
                />
              </li>
            </ul>
            <SheetLines
              marks={{ 'data-testid': 'cost-block' }}
              lines={[
                {
                  label: t('Estimated price'),
                  value:
                    trade.price === null ? (
                      t('No live price')
                    ) : (
                      <>
                        <span className="app-num">{num.price(trade.price)}</span>
                        {trade.away ? null : <StatusWord tone="live">{t('Live')}</StatusWord>}
                      </>
                    ),
                  line: 'price',
                  desktop: true,
                },
                { label: t('Fee'), value: feeWords(trade, t), line: 'fee' },
                { label: t('Price protection'), value: protectionWords(trade, t), line: 'protection' },
              ]}
            />
          </div>
          <Notices trade={trade} t={t} onDesk={() => open('desk')} />
          <AmountPad label={t('Amount keys')} deleteLabel={t('Delete')} onKey={(next) => entry.type(next(trade.amount))} />
          {pair ? (
            <OnlyOn on="desktop">
              <div className="app-tradesheet__door">
                <Door href={`/trade/spot/${encodeURIComponent(pair.symbol)}`}>{t('More order types on the desk')}</Door>
              </div>
            </OnlyOn>
          ) : null}
        </>
      )}
    </>
  );
  const cost = trade.spend === null ? `0.00 ${PAY}` : inUnit(formatAmount(trade.spend), PAY);
  const label = buying ? t(inline ? 'Budget' : 'Order amount') : t('You get about');
  const outlay = trade.ready && trade.quote ? outlayOf(trade.quote) : null;
  const value =
    inline && !trade.ready
      ? t('No quote')
      : buying
        ? outlay
          ? t('Up to {value}', { value: inUnit(outlay.most, outlay.asset) })
          : trade.byCoin && trade.spend !== null
            ? t('Up to {value}', { value: `${cents(formatAmount(trade.spend))} ${PAY}` })
            : cost
        : trade.getAbout === null && !desk
          ? `0.00 ${PAY}`
          : `${cents(trade.getAbout)} ${PAY}`;
  const action = trade.ready ? (
    <Key variant="lime" disabled={asking} aria-busy={asking || undefined} onClick={() => void trade.review()}>
      {asking ? t('Getting a price') : buying ? t('Review buy') : t('Review sell')}
    </Key>
  ) : inline || desk || trade.away ? (
    <Key variant="quiet" disabled>
      {buying ? t('Review buy') : t('Review sell')}
    </Key>
  ) : null;
  const foot = (
    <Foot trade={trade} t={t} onDeposit={onDeposit}>
      {inline ? (
        <div className="trace-review">
          <div>
            <span>{label}</span>
            <bdi>{value}</bdi>
          </div>
          <StaysNote trade={trade} t={t} />
          {action}
        </div>
      ) : (
        <>
          <StaysNote trade={trade} t={t} />
          <SheetFootEnd what={<What label={label} value={value} />}>{action}</SheetFootEnd>
        </>
      )}
    </Foot>
  );
  return { body, foot };
}

export function useConvertForm(trade: Trade, open: OpenStep, onDeposit: () => void): FormParts {
  const { t } = venueTradeCopy.useCopy();
  const vt = venueConvertCopy.useCopy().t;
  const desk = useAppProduct() === 'desktop';
  const { timeZone } = usePreferences();
  const { hidden, own } = useOwnFigures();
  const { from, to, pair, side, partner, quote, cap, conversion } = trade;
  const quoteAsset = pair?.quote ?? PAY;
  const coin = marketName(pair?.base ?? to);
  const asking = conversion.quote.state === 'asking';
  const pricing = trade.limitReview.stage === 'reading';
  const entry = useEntry({
    trade,
    label: t('Amount to convert'),
    unit: marketName(from),
    t,
    note: (
      <>
        {t('Amount to convert')} ·{' '}
        <TextKey quiet testId="cvt-limit-words" onPress={() => open('desk')}>
          {cap ? t('Limit per conversion', { amount: num.exact(cap.amount), asset: cap.asset }) : t('Limit not set')}
        </TextKey>
      </>
    ),
  });
  const ownPrice = to === quoteAsset ? null : trade.price;
  const preset = (value: string) => ({ id: value, label: value, onPress: () => entry.type(value) });
  const body = (
    <>
      <ChipGroup
        spread
        label={t('How to convert')}
        chosen={trade.resting ? 'limit' : 'instant'}
        onChoose={(mode) => trade.setLimit(mode === 'limit')}
        options={[
          { id: 'instant', label: t('Instant') },
          { id: 'limit', label: t('Limit') },
        ]}
      />
      <div className="app-box" data-testid="from-field">
        <ul className="app-rows app-route">
          <li>
            <PickRow
              lead={<Coin asset={from} />}
              sub={t('From')}
              name={<CoinWords asset={from} />}
              end={
                <span className="app-row__end" data-testid="cvt-available">
                  <span className="app-row__value app-num">{own(shownAmount(trade.free, from))}</span>{' '}
                  <span className="app-row__note app-t2">{partner ? t('In your bank account') : t('Available')}</span>
                </span>
              }
              label={t('Change the From asset')}
              onPress={() => open('from')}
            />
          </li>
        </ul>
      </div>
      <div className="app-swapkey">
        <Key variant="quiet" data-testid="cvt-swap" aria-label={t('Swap From and To')} disabled={partner !== null} onClick={trade.swap}>
          <DrawnIcon name="flip" />
        </Key>
      </div>
      <div className="app-box" data-testid="to-field">
        <ul className="app-rows app-route">
          <li>
            <PickRow
              lead={<Coin asset={to} />}
              sub={t('To')}
              name={<CoinWords asset={to} />}
              end={
                <>
                  <span className="app-row__value app-num">
                    {trade.getAbout !== null
                      ? t('About {value}', { value: shownAmount(trade.getAbout, to) })
                      : ownPrice === null
                        ? '—'
                        : num.price(ownPrice)}
                  </span>
                  <span className="app-row__note app-t2">
                    {trade.getAbout !== null || ownPrice === null ? marketName(to) : t('USDC each', { asset: quoteAsset })}
                  </span>
                </>
              }
              label={t('Change the To asset')}
              onPress={() => open('to')}
            />
          </li>
        </ul>
      </div>
      <div className="app-tradesheet__entry">
        {entry.field}
        <QuickKeys
          label={t('Quick amounts')}
          keys={[
            ...(side === 'buy'
              ? [preset('100'), preset('250')]
              : [hidden ? null : { id: 'quarter', label: t('Quarter'), onPress: () => trade.shareOf(4n) }]),
            hidden ? null : { id: 'half', label: t('Half'), onPress: () => trade.shareOf(2n) },
            hidden ? null : { id: 'max', label: t('Max'), onPress: () => trade.shareOf(1n) },
          ]}
        />
      </div>
      {partner ? (
        <SheetNotice
          role="note"
          testId="cvt-linked"
          marks={{ 'data-cash': partner.asset, 'data-via': partner.via }}
          title={vt('Linked title')}
        >
          {vt('Linked body', { label: partner.label, via: partner.via, from, to })}
          {trade.resting ? ` ${vt('Limit cash')}` : null}
        </SheetNotice>
      ) : null}
      {trade.resting ? (
        <UnitField
          label={t('Target rate')}
          unit={t('Target unit', { quote: quoteAsset, base: coin })}
          value={trade.target}
          onChange={(raw) => {
            const next = typedDecimal(raw, 8);
            if (next !== null) trade.setTarget(next);
          }}
          hint={trade.price === null ? t('Target hint unpriced') : t('Target hint', { price: num.price(trade.price) })}
        />
      ) : (
        <>
          <div className="app-box" data-testid="cvt-quote" data-quote-id={quote?.quoteId}>
            <SheetLines
              lines={[
                {
                  label: t('Rate'),
                  value:
                    trade.price === null
                      ? t('No live price')
                      : t('Rate value', { base: coin, price: `${num.exactPrice(quote?.bestPrice.price ?? trade.price)} ${quoteAsset}` }),
                  line: 'rate',
                },
                { label: t('Price protection'), value: protectionWords(trade, t), line: 'protection', desktop: true },
                { label: t('Fee'), value: feeWords(trade, t), line: 'fee' },
                { label: t('Price source'), value: t('Live book'), line: 'source', desktop: true },
              ]}
            />
          </div>
          {quote ? (
            <div className="app-heldrow app-label app-t2" data-testid="cvt-fresh">
              <span>{t('Not held')}</span>
              <span>
                {conversion.stale
                  ? t('Past its window')
                  : t('Fresh until {time}', { time: clockSeconds(Date.parse(quote.freshUntil), timeZone) })}
              </span>
            </div>
          ) : null}
        </>
      )}
      <Notices trade={trade} t={t} onDesk={() => open('desk')} />
    </>
  );
  const foot = (
    <>
      <AmountPad label={t('Amount keys')} deleteLabel={t('Delete')} onKey={(next) => entry.type(next(trade.amount))} />
      <Foot trade={trade} t={t} onDeposit={onDeposit}>
        <StaysNote trade={trade} t={t} />
        <SheetFootEnd
          what={
            <What
              label={t('You get about')}
              value={`${trade.getAbout === null && !desk ? '0.00' : shownAmount(trade.getAbout, to)} ${marketName(to)}`}
            />
          }
        >
          {trade.resting ? (
            trade.canRest ? (
              <Key variant="lime" disabled={pricing} aria-busy={pricing || undefined} onClick={() => void trade.reviewLimit()}>
                {pricing ? t('Getting a price') : vt('Review limit convert')}
              </Key>
            ) : null
          ) : trade.ready ? (
            <Key variant="lime" disabled={asking} aria-busy={asking || undefined} onClick={() => void trade.review()}>
              {asking ? t('Getting a price') : t('Preview conversion')}
            </Key>
          ) : (desk && trade.amount === '') || trade.away ? (
            <Key variant="quiet" disabled>
              {t('Preview conversion')}
            </Key>
          ) : null}
        </SheetFootEnd>
      </Foot>
    </>
  );
  return { body, foot };
}
