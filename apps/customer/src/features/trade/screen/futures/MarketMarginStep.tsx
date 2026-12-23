import { useRef, useState } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { parseAmount } from '../../../../shared/money';
import { canonicalDecimal, draftId, isNotOffered, keys, type VenueMarket } from '../../venue-api';
import { useVenueRead } from '../../venue/shared-read';
import {
  AsOfLine,
  OutcomeLine,
  ReadProblem,
  VENUE_POLL_MS,
  keepsDraft,
  useVenueApi,
  type ActionResult,
  type RunAction,
} from '../../venue/VenueKit';
import { useMarketMarginReview, type MarketMarginMove } from './market-margin-review';
import { futuresVenueCopy } from './venue-copy';
import { deskName } from '../../venue/desk-name';

export const marketMarginId = (symbol: string) => `venue-market-margin-${symbol}`;

export function MarketMarginStep({ market, owner, run }: { market: VenueMarket; owner: string; run: RunAction }) {
  const { t } = futuresVenueCopy.useCopy();
  const venue = useVenueApi();
  const read = useVenueRead((signal) => venue.marketMargin(owner, market.symbol, signal), `mm:${owner}:${market.symbol}`, VENUE_POLL_MS);
  const rule = market.marginAccount?.known ? market.marginAccount.value : null;
  const [amount, setAmount] = useState('');
  const [result, setResult] = useState<ActionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const draft = useRef<{ terms: string; id: string } | null>(null);
  const review = useMarketMarginReview({
    owner,
    symbol: market.symbol,
    name: rule?.name ?? '',
    asset: rule?.collateralAsset ?? '',
    send: async ({ direction, amount: value }) => {
      const terms = `${direction}:${value}`;
      if (draft.current?.terms !== terms) draft.current = { terms, id: draftId() };
      const answer = await run({
        kind: 'market_margin_transfer',
        symbol: market.symbol,
        direction,
        asset: rule!.collateralAsset,
        amount: value,
        moveKey: keys.marketMargin(owner, market.symbol, direction, draft.current.id),
      }).catch((): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null }));
      setResult(answer);
      if (!keepsDraft(answer)) draft.current = null;
      read.reload();
    },
  });
  if (!rule) return null;

  function move(direction: MarketMarginMove['direction']) {
    setProblem(null);
    let value: string;
    try {
      value = canonicalDecimal(amount);
      if (parseAmount(value) <= 0n) throw new Error('not above zero');
    } catch {
      return setProblem(t('Market margin amount invalid'));
    }
    review.ask({ direction, amount: value });
  }

  const held = read.data?.value ?? null;
  const refused = isNotOffered(read.failure);
  return (
    <section
      className="lt-panel"
      id={marketMarginId(market.symbol)}
      tabIndex={-1}
      aria-label={t('Market margin')}
      data-testid="venue-market-margin"
    >
      <h2 className="lt-panel-title">{t('Market margin')}</h2>
      <p data-testid="venue-market-margin-note">{t('Market margin note', { name: rule.name, symbol: deskName(market.symbol) })}</p>
      {refused ? (
        <p className="lt-quiet" data-line="not-published">
          {t('Market margin not published')}
        </p>
      ) : (
        <ReadProblem failure={read.failure} venueName={rule.name} />
      )}
      <dl className="lt-kv">
        <div>
          <dt>{t('Market margin name')}</dt>
          <dd data-testid="venue-market-margin-name">{rule.name}</dd>
        </div>
        <div>
          <dt>{t('Market margin collateral')}</dt>
          <dd data-testid="venue-market-margin-collateral">{rule.collateralAsset}</dd>
        </div>
        <div>
          <dt>{t('Market margin mode')}</dt>
          <dd data-testid="venue-market-margin-mode" data-mode={rule.marginMode}>
            {t(`mode_${rule.marginMode}`)}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin free')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-free">
            {held ? held.free : ''}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin used')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-used">
            {held ? held.locked : ''}
          </dd>
        </div>
        <div>
          <dt>{t('Market margin total')}</dt>
          <dd className="lt-num" data-testid="venue-market-margin-total">
            {held ? held.total : ''}
          </dd>
        </div>
      </dl>
      <AsOfLine of={read.data} />
      {read.data ? (
        <>
          <Field
            label={t('Market margin amount', { asset: rule.collateralAsset })}
            aria-label={t('Market margin amount', { asset: rule.collateralAsset })}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Button tone="secondary" disabled={review.busy} onClick={() => move('into_market')}>
            {t('Market margin in')}
          </Button>
          <Button tone="secondary" disabled={review.busy} onClick={() => move('out_of_market')}>
            {t('Market margin out')}
          </Button>
        </>
      ) : null}
      {review.sheet}
      {(problem ?? review.problem) ? (
        <p className="lt-callout lt-callout-bad" role="alert">
          {problem ?? review.problem}
        </p>
      ) : null}
      <OutcomeLine result={result} owner={owner} />
    </section>
  );
}
