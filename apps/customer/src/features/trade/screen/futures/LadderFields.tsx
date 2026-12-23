import { DecimalInput, KeyValue } from '@intafaced/ui/lit/templates';
import { displayAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { priceStepOf } from '../perps/price-step';
import { ladderCopy } from './ladder-copy';
import type { LadderDraft, LadderPlan, LadderRefusal, LadderTotals } from './ladder-plan';
import { deskName } from '../../venue/desk-name';

const PRECISION = 18;

type Say = ReturnType<typeof ladderCopy.useCopy>['t'];

export function ladderRefusalText(t: Say, refusal: LadderRefusal, market: Pick<VenueMarket, 'baseAsset' | 'quoteAsset'>): string {
  switch (refusal.reason) {
    case 'count_range':
      return t('count_range', { fewest: String(refusal.fewest), most: String(refusal.most) });
    case 'price_off_step':
      return t('price_off_step', { field: t(`field_${refusal.field}`), step: refusal.step });
    case 'size_off_step':
      return t('size_off_step', { step: refusal.step });
    case 'rung_below_lot':
      return t('rung_below_lot', { lot: `${refusal.lot} ${deskName(market.baseAsset)}` });
    case 'rung_below_minimum':
      return t('rung_below_minimum', {
        minimum: displayAmount(refusal.minimum),
        quote: market.quoteAsset,
        size: refusal.size,
        base: deskName(market.baseAsset),
        price: displayAmount(refusal.price),
      });
    default:
      return t(refusal.reason);
  }
}

export function LadderFields({
  market,
  draft,
  onDraft,
  size,
  sizeId,
  onSize,
  plan,
  totals,
  quoted,
}: {
  market: VenueMarket;
  draft: LadderDraft;
  onDraft: (next: LadderDraft) => void;
  size: string;
  sizeId: string;
  onSize: (next: string) => void;
  plan: LadderPlan;
  totals: LadderTotals | null;
  quoted: (value: string | null) => string;
}) {
  const { t } = ladderCopy.useCopy();
  const steps = (field: string) => ({ up: t('Step up', { field }), down: t('Step down', { field }) });
  const typedAll = draft.start.trim() !== '' && draft.end.trim() !== '' && draft.count.trim() !== '' && size.trim() !== '';
  return (
    <div className="lt-stack-tight" data-testid="venue-ladder">
      <p className="lt-note">{t('Ladder note')}</p>
      <DecimalInput
        label={t('Start price', { quote: market.quoteAsset })}
        value={draft.start}
        precision={PRECISION}
        tick={priceStepOf(market, draft.start)}
        min={market.tickSize}
        stepLabels={steps(t('field_start'))}
        data-testid="venue-ladder-start"
        onValueChange={(start) => onDraft({ ...draft, start })}
      />
      <DecimalInput
        label={t('End price', { quote: market.quoteAsset })}
        value={draft.end}
        precision={PRECISION}
        tick={priceStepOf(market, draft.end)}
        min={market.tickSize}
        stepLabels={steps(t('field_end'))}
        data-testid="venue-ladder-end"
        onValueChange={(end) => onDraft({ ...draft, end })}
      />
      <DecimalInput
        label={t('Number of orders')}
        value={draft.count}
        precision={0}
        tick="1"
        min="2"
        stepLabels={steps(t('field_count'))}
        data-testid="venue-ladder-count"
        onValueChange={(count) => onDraft({ ...draft, count })}
      />
      <DecimalInput
        id={sizeId}
        label={t('Total size', { asset: deskName(market.baseAsset) })}
        value={size}
        precision={PRECISION}
        tick={market.lotSize}
        min={market.lotSize}
        stepLabels={steps(t('field_size'))}
        data-testid="perps-ticket-size"
        onValueChange={onSize}
      />
      {plan.ok ? (
        <div data-testid="venue-ladder-rungs" data-count={plan.rungs.length}>
          <p className="lt-strong">{t('Rungs')}</p>
          <KeyValue
            rows={[
              ...plan.rungs.map((rung, i) => ({
                label: t('Rung label', { index: String(i + 1) }),
                value: t('Rung value', {
                  size: rung.size,
                  base: deskName(market.baseAsset),
                  price: displayAmount(rung.price),
                  quote: market.quoteAsset,
                }),
              })),
              { label: t('Ladder value'), value: quoted(totals?.value ?? null) },
              { label: t('Ladder margin'), value: quoted(totals?.margin ?? null) },
              { label: t('Ladder fees'), value: quoted(totals?.fee ?? null) },
            ]}
          />
        </div>
      ) : typedAll ? (
        <p className="lt-note lt-note-bad" role="status" data-testid="venue-ladder-refused" data-reason={plan.reason}>
          {ladderRefusalText(t, plan, market)}
        </p>
      ) : null}
    </div>
  );
}
