/*
 * Buy and sell in the APP system's Trade sheet (/trade/buy): the form, its review, its receipt and its states. The state
 * and the order flow are useBuyForm's (BuyCard.tsx), unchanged; only the markup is the system's.
 */
import { ChooseField, Door, Icon, Key, SheetFootEnd, StatusWord, What } from '@intafaced/ui/app';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { classifyRefusal, fmtAmount, fmtPct, fmtPrice, fmtUsd, type MarketRow } from '../../../../data';
import { isHiddenPath } from '../../../../app/feature-registry';
import { normalizePair } from '../../../../app/navigation';
import { TradingHoldReason } from '../../../account';
import { typedDecimal, type KitStateProps } from '../kit-parts';
import {
  AmountEntry,
  AmountPad,
  CoinMark,
  PickRow,
  QuickKeys,
  SheetBody,
  SheetDialog,
  SheetHead,
  SheetLine,
  SheetLines,
  SheetNotice,
  SheetState,
  TradeTabs,
  type SheetLine as Line,
} from '../sheet-parts';
import { convertCopy } from '../convert/copy';
import { AssetPicker } from './AssetPicker';
import { ACTIVITY_HREF, useBuyForm, type BuyFormProps } from './BuyCard';
import type { ReviewState } from './BuyReview';
import { buyCopy } from './copy';
import { costRows, spreadOf } from './cost';
import { formatGet } from './cost-format';
import type { CoinOption } from './order-plan';
import type { Receipt } from './receipt';
import { fractionDigits } from './trade-math';

/** One of the card's states inside the sheet: its head and the state's designed message. */
export function SheetStateFrame({ head, ...state }: KitStateProps & { head: string }) {
  return (
    <>
      <SheetHead title={head} />
      <SheetBody>
        <SheetState {...state} />
      </SheetBody>
    </>
  );
}

const FRESH_TONE = { live: 'live', stale: 'waiting', refused: 'plain', unknown: 'plain' } as const;

export function BuyTicket(props: BuyFormProps) {
  const m = useBuyForm(props);
  const { t } = m;
  const ct = convertCopy.useCopy().t;
  const { market, buying, plan, estimate, note, busy } = m;
  const rows = plan.ok
    ? costRows({
        side: m.side,
        base: plan.base,
        price: m.price,
        baseAsset: market.base,
        quoteAsset: m.quote,
        preview: estimate.state === 'ready' ? estimate.preview : null,
      })
    : null;
  const getValue = rows ? formatGet(rows.get, market.base, m.lotPlaces, t) : null;
  const typed = (raw: string) => {
    const next = typedDecimal(raw, m.precision);
    if (next === null || next === m.amount) return;
    m.reset();
    m.setAmount(next);
  };
  const availableText =
    m.available.state === 'ready'
      ? t('Available {value}', {
          value: m.hideBalances ? HIDDEN_MASK : `${fmtAmount(m.available.value, { places: 8, round: 'down' })} ${m.spendAsset}`,
        })
      : t('Available loading');
  const name = `${m.coinLabel ? `${m.coinLabel} · ` : ''}${m.coin.base}`;
  const reviewLabel =
    busy === 'review'
      ? t('Checking')
      : !plan.ok && plan.problem.kind === 'empty'
        ? t('Enter an amount')
        : m.waitingForPrice
          ? t('Waiting for a price')
          : buying
            ? t('Review buy')
            : t('Review sell');
  const what = buying
    ? { label: t('All-in cost'), value: rows?.estimated == null ? '—' : fmtUsd(rows.estimated) }
    : { label: t('You get about'), value: getValue ?? '—' };

  const costLines: Line[] = rows
    ? [
        {
          label: buying ? t('Estimated cost') : t('Estimated value'),
          value: rows.estimated === null ? t('Not known') : t('About {value}', { value: fmtUsd(rows.estimated) }),
        },
        {
          label: t('Fee'),
          value:
            rows.fee === null
              ? t('Not known')
              : [
                  `${fmtAmount(rows.fee.amount, { places: 8 })} ${rows.fee.asset ?? ''}`.trim(),
                  rows.fee.usd === null ? null : t('Fee in dollars', { value: fmtUsd(rows.fee.usd) }),
                ]
                  .filter(Boolean)
                  .join(' '),
        },
        { label: t('You get about'), value: getValue ?? t('Not known') },
        { label: buying ? t('Most you can pay') : t('Least you get'), value: rows.limit === null ? t('Not known') : fmtUsd(rows.limit) },
      ]
    : [];

  return (
    <>
      <SheetHead title={t('Trade')} />
      <div data-testid="buy-form__top">
        <TradeTabs
          chosen={m.side}
          label={t('Buy or sell')}
          words={{ buy: t('Buy'), sell: t('Sell'), convert: ct('Convert') }}
          onSide={(next) => {
            if (next !== m.side) m.onSide(next);
          }}
        />
      </div>
      <SheetBody>
        <AmountEntry
          label={t('Amount in {unit}', { unit: m.unit === 'quote' ? 'USD' : market.base })}
          unit={m.unit === 'quote' ? 'USD' : market.base}
          value={m.amount}
          onChange={typed}
          onBlur={() => {
            if (m.amount.endsWith('.')) m.setAmount(m.amount.slice(0, -1));
          }}
          invalid={Boolean(m.inlineError)}
          hint={m.inlineError ?? undefined}
          disabled={busy === 'max'}
          note={<span data-testid="approx">{m.approx}</span>}
        />
        <QuickKeys
          label={t('Amount')}
          keys={[
            m.available.state === 'ready' && !m.signedOut
              ? { id: 'max', label: t('Max'), disabled: busy === 'max', onPress: () => void m.onMax() }
              : null,
            {
              id: 'unit',
              label: t('Enter in {unit}', { unit: m.unit === 'quote' ? market.base : 'USD' }),
              onPress: () => {
                m.setAmount('');
                m.setUnit(m.unit === 'quote' ? 'base' : 'quote');
                m.reset();
              },
            },
          ]}
        />

        <div className="app-box">
          <ul className="app-rows app-route">
            <li>
              <PickRow
                testId="buy-row"
                nameTestId="coin-row"
                lead={<CoinMark asset={m.coin.base} />}
                sub={buying ? t('Coin row buy') : t('Coin row sell')}
                name={m.lockAsset ? m.coin.base : name}
                label={m.lockAsset ? undefined : t('Change coin')}
                onPress={m.lockAsset ? undefined : () => m.setPickerOpen(true)}
              />
            </li>
            <li>
              <div className="app-row app-row--plain" data-testid="buy-row" data-static="true">
                <span className="app-row__lead">
                  <Icon name="money" />
                </span>
                <span className="app-row__main" data-testid="buy-row__text">
                  {m.payChoices.length > 1 ? (
                    <span className="app-tradesheet__select">
                      <ChooseField
                        label={buying ? t('Pay with') : t('Receive in')}
                        value={m.quote}
                        options={m.payChoices.map((asset) => ({ value: asset, label: t('{asset} balance', { asset }) }))}
                        onChange={(asset) => {
                          m.setPayer(asset);
                          m.setAmount('');
                          m.reset();
                        }}
                      />
                    </span>
                  ) : (
                    <>
                      <span className="app-row__sub">{buying ? t('Pay with') : t('Receive in')}</span>
                      <span className="app-row__name">{t('{asset} balance', { asset: m.quote })}</span>
                    </>
                  )}
                </span>
                <span className="app-row__end">
                  <span className="app-row__note app-num" data-testid="available">
                    {availableText}
                  </span>
                </span>
              </div>
            </li>
          </ul>
          {plan.ok ? (
            <SheetLines
              marks={{ 'data-testid': 'cost-block' }}
              lines={[
                {
                  label: t('Estimated price'),
                  testId: 'price',
                  value: (
                    <>
                      <span>{m.priceLine}</span>{' '}
                      <span data-testid="price-freshness" role="status" data-freshness={m.freshness} title={m.freshnessReason}>
                        <StatusWord tone={FRESH_TONE[m.freshness as keyof typeof FRESH_TONE]}>
                          {t(
                            m.freshness === 'live'
                              ? 'Price live'
                              : m.freshness === 'stale'
                                ? 'Price stale'
                                : m.freshness === 'refused'
                                  ? 'Price refused word'
                                  : 'Price unknown',
                          )}
                        </StatusWord>
                      </span>
                    </>
                  ),
                  note: m.freshnessReason,
                },
                ...costLines,
              ]}
            />
          ) : null}
        </div>

        {estimate.state === 'refused' ? (
          <SheetState
            kind="refused"
            title={estimate.copy.title}
            body={estimate.copy.body}
            code={estimate.copy.reference}
            action={estimate.copy.action}
          />
        ) : null}
        {estimate.state === 'refused' && classifyRefusal(estimate.code) === 'tradingOnHold' ? <TradingHoldReason /> : null}
        {m.problem ? <SheetState kind="refused" title={m.problem.title} body={m.problem.body ?? ''} action={m.problem.action} /> : null}
        {m.problem && classifyRefusal(m.problem.code) === 'tradingOnHold' ? <TradingHoldReason /> : null}
        {note.state === 'pending' ? (
          <SheetNotice
            role="alert"
            testId="pending"
            marks={{ 'data-refusal': 'refused' }}
            title={m.uncertainId === note.pending.id ? t('Not confirmed title') : t('Earlier order title')}
            keys={
              <>
                {note.pending.kind === 'cancel' ? (
                  <Key variant="line" disabled={busy === 'check'} aria-busy={busy === 'check' || undefined} onClick={m.onCheckCancel}>
                    {busy === 'check' ? t('Checking order') : t('Check again')}
                  </Key>
                ) : null}
                {note.pending.kind === 'place' ? (
                  <Key variant="line" disabled={busy === 'check'} aria-busy={busy === 'check' || undefined} onClick={m.onCheck}>
                    {busy === 'check' ? t('Checking order') : t('Check order')}
                  </Key>
                ) : null}
                <Key variant="line" href={ACTIVITY_HREF}>
                  {t('View in Activity')}
                </Key>
              </>
            }
          >
            {m.uncertainId === note.pending.id
              ? t('Not confirmed body')
              : note.pending.kind === 'convert'
                ? t('Earlier convert body')
                : t('Earlier order body')}
            {m.checked ? <> {m.checked}</> : null}
          </SheetNotice>
        ) : null}
        {note.state === 'unreadable' ? <SheetLine role="alert">{t('No safe storage')}</SheetLine> : null}
        {m.priceStale && !m.signedOut ? <SheetLine testId="stale-hint">{t('Price stale hint')}</SheetLine> : null}
        <AmountPad
          label={t('Keypad')}
          deleteLabel={t('Delete')}
          onKey={(next) => {
            if (busy !== 'max') typed(next(m.amount));
          }}
        />
      </SheetBody>
      <SheetFootEnd what={<What label={what.label} value={what.value} />}>
        {m.signedOut ? (
          <Key variant="lime" href={m.loginHref}>
            {buying ? t('Log in to buy') : t('Log in to sell')}
          </Key>
        ) : (
          <Key variant="lime" disabled={!m.ready} aria-busy={busy === 'review' || undefined} onClick={m.onReview}>
            {reviewLabel}
          </Key>
        )}
      </SheetFootEnd>

      {m.review ? (
        <BuyReviewSheet
          review={m.review}
          market={market}
          busy={busy === 'place'}
          message={m.reviewMessage}
          onCancel={() => {
            m.setReview(null);
            m.setReviewMessage(null);
          }}
          onConfirm={m.onConfirm}
        />
      ) : null}
      {m.lockAsset || !m.pickerOpen ? null : (
        <AssetPicker
          open={m.pickerOpen}
          onOpenChange={m.setPickerOpen}
          title={t('Choose a coin')}
          searchLabel={t('Search coins')}
          noMatch={(query) => t('No coin matches', { query })}
          items={m.pickerItems}
          selected={m.coin.base}
          onPick={m.onPickCoin}
        />
      )}
    </>
  );
}

/** Review: the last step before an order is sent, a sheet over the page whose one wide lime key confirms. */
function BuyReviewSheet({
  review,
  market,
  busy,
  message,
  onCancel,
  onConfirm,
}: {
  review: ReviewState;
  market: MarketRow;
  busy: boolean;
  message: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = buyCopy.useCopy();
  const buying = review.draft.side !== 'sell';
  const places = fractionDigits(market.lotSize) ?? 8;
  const protection = review.preview.protectionPrice ?? null;
  const price = review.price ?? null;
  const rows = costRows({
    side: review.draft.side,
    base: review.draft.amount,
    price,
    baseAsset: market.base,
    quoteAsset: market.quote,
    preview: review.preview,
  });
  const getValue = formatGet(rows.get, market.base, places, t) ?? '—';
  const payValue = rows.estimated == null ? '—' : fmtUsd(rows.estimated);
  const limitValue = rows.limit == null ? '—' : fmtUsd(rows.limit);
  const spread = spreadOf(review.bid, review.ask);
  const tick = (value: string | null) => (value === null ? '—' : `$${fmtPrice(value, market.tickSize)}`);
  const cancel = () => {
    if (!busy) onCancel();
  };
  return (
    <SheetDialog
      alert
      title={buying ? t('Review your buy') : t('Review your sell')}
      description={buying ? t('Review hint') : t('Review hint sell')}
      back={{ label: t('Cancel'), onPress: cancel }}
      onClose={cancel}
      foot={
        <Key variant="lime" wide="money-last-step" disabled={busy} aria-busy={busy || undefined} onClick={onConfirm}>
          {busy ? t('Sending') : buying ? t('Confirm buy') : t('Confirm sell')}
        </Key>
      }
    >
      <div className="app-box">
        <SheetLines
          lines={[
            buying
              ? { label: t('You pay about'), value: payValue, testId: 'review-pay' }
              : { label: t('You sell'), value: `${fmtAmount(review.draft.amount, { places })} ${market.base}`, testId: 'review-pay' },
            { label: t('You get about'), value: getValue, testId: 'review-get', total: true },
            {
              label: t('Price'),
              value: price === null ? '—' : t('Price per coin', { price: `$${fmtPrice(price, market.tickSize)}`, coin: market.base }),
            },
            { label: t('Best bid'), value: tick(review.bid), testId: 'review-bid' },
            { label: t('Best ask'), value: tick(review.ask), testId: 'review-ask' },
            {
              label: t('Spread'),
              value:
                spread === null
                  ? '—'
                  : t('Spread value', {
                      width: `$${fmtPrice(spread.width, market.tickSize)}`,
                      share: fmtPct(spread.ratio, { places: 3, signed: false }),
                    }),
              testId: 'review-spread',
            },
            {
              label: t('Fee'),
              value: (
                <>
                  <span data-testid="review-fee">
                    {review.preview.estimatedFee === null
                      ? '—'
                      : `${fmtAmount(review.preview.estimatedFee, { places: 8 })} ${review.preview.feeAsset ?? ''}`.trim()}
                  </span>
                  {rows.fee?.usd != null ? (
                    <span data-testid="review-fee-usd"> {t('Fee in dollars', { value: fmtUsd(rows.fee.usd) })}</span>
                  ) : null}
                </>
              ),
            },
            { label: buying ? t('Most you can pay') : t('Least you get'), value: limitValue, testId: 'review-limit' },
            protection !== null
              ? {
                  label: t('Price protection'),
                  value: buying
                    ? t('Protection buy', { price: `$${fmtPrice(protection, market.tickSize)}` })
                    : t('Protection sell', { price: `$${fmtPrice(protection, market.tickSize)}` }),
                  testId: 'review-protection',
                }
              : null,
          ]}
        />
      </div>
      {review.changed ? (
        <SheetLine role="status" testId="review-changed">
          {t('Price moved')}
        </SheetLine>
      ) : null}
      {message ? <SheetNotice role="alert">{message}</SheetNotice> : null}
    </SheetDialog>
  );
}

/** The receipt in the sheet: what happened, its lines at 40 and one grey key back (rule 15). */
export function BuyReceiptSheet({ receipt, coin, onDone }: { receipt: Receipt; coin: CoinOption; onDone: () => void }) {
  const { t } = buyCopy.useCopy();
  const selling = receipt.side === 'sell';
  const paid = receipt.cost === null ? '—' : fmtUsd(receipt.cost);
  const filled = fmtAmount(receipt.filled, { places: 8 });
  const partial = receipt.status === 'partial';
  const none = receipt.status === 'none';
  const open = receipt.status === 'open';
  return (
    <div className="app-tradesheet__flow" role="status" data-testid="receipt" data-status={receipt.status}>
      <SheetHead title={t('Receipt')} />
      <SheetBody>
        <div className="app-receipt">
          <span className="app-receipt__mark" aria-hidden="true">
            <Icon name={none ? 'close' : open ? 'clock' : 'check'} />
          </span>
          <h3 data-testid="buy-receipt__title" className="app-title">
            {none
              ? t('Not filled title')
              : open
                ? t('Still working title')
                : selling
                  ? t('You sold {amount} {coin}', { amount: filled, coin: coin.base })
                  : t('You bought {amount} {coin}', { amount: filled, coin: coin.base })}
          </h3>
          {none ? <p className="app-label app-t2">{t('Not filled body')}</p> : null}
          {open ? <p className="app-label app-t2">{t('Still working body')}</p> : null}
          {partial ? (
            <p className="app-label app-t2">
              {t('Partly filled', { done: filled, total: fmtAmount(receipt.amount, { places: 8 }), coin: coin.base })}
            </p>
          ) : null}
        </div>
        {none || open ? null : (
          <div className="app-box">
            <SheetLines
              lines={[
                { label: selling ? t('Received') : t('Paid'), value: paid, testId: 'receipt-cost' },
                receipt.average !== null ? { label: t('Average price'), value: `$${fmtPrice(receipt.average, null)}` } : null,
                receipt.fee
                  ? {
                      label: t('Fee'),
                      testId: 'receipt-fee',
                      value: `${fmtAmount(receipt.fee.cost, { places: 8 })} ${receipt.fee.currency}${
                        receipt.fee.usd !== null ? ` ${t('Fee in dollars', { value: fmtUsd(receipt.fee.usd) })}` : ''
                      }`,
                    }
                  : null,
              ]}
            />
          </div>
        )}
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

/** No coin here but coins on the venue's spot desk: one door to each desk. */
export function VenueSpotSheet({ markets }: { markets: MarketRow[] }) {
  const { t } = buyCopy.useCopy();
  return (
    <>
      <SheetHead title={t('Trade')} />
      <SheetBody>
        <div data-testid="buy-venue-desks" data-kind="empty">
          <div className="app-note app-note--center app-note--tight">
            <span className="app-head">{t('Venue spot title')}</span>
            <p>{t('Venue spot body')}</p>
          </div>
          <ul className="app-rows">
            {markets.map((market) => {
              const desk = `/trade/spot/${normalizePair(market.symbol)}`;
              const words = t('Buy {coin} on the spot desk', { coin: market.base });
              return (
                <li key={market.symbol} data-testid="buy-venue-desk" data-symbol={market.symbol}>
                  {isHiddenPath(desk) ? (
                    <span className="app-row app-row--plain app-row--one">
                      <span className="app-row__main">
                        <span className="app-row__name">{words}</span>
                      </span>
                    </span>
                  ) : (
                    <a className="app-row app-row--one" href={desk}>
                      <span className="app-row__lead">
                        <CoinMark asset={market.base} />
                      </span>
                      <span className="app-row__main">
                        <span className="app-row__name">{words}</span>
                      </span>
                      <span className="app-row__chev">
                        <Icon name="chev" small />
                      </span>
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </SheetBody>
    </>
  );
}
