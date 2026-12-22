import type { ReactNode } from 'react';
import { Button, Segmented } from '@intafaced/ui/lit';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { fmtPrice } from '../../../../data/format';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { amountAtStep, priceAtTick } from '../../venue/own-step';
import { kindThatWaits, waitsAbove, type WaitingEntry, type EntryKind } from '../../venue/waiting-entry';
import type { OrderIntent, VenueMarket, VenuePreview } from '../../venue-api';
import { priceStepOf } from '../perps/price-step';
import { waitingEntryCopy } from './waiting-entry-copy';

type Side = 'buy' | 'sell';
type Then = 'market' | 'limit';

const STILL_REFUSED_PRECISION = 18;

export function firesNowText(
  t: ReturnType<typeof waitingEntryCopy.useCopy>['t'],
  entry: WaitingEntry,
  { side, mark, market }: { side: Side; mark: string; market: VenueMarket },
): string {
  return t(`Fires now ${entry.kind} ${side}`, {
    mark: priceAtTick(mark, market.tickSize),
    price: fmtPrice(entry.price.trim(), market.tickSize),
  });
}

export function WaitingEntryFields({
  entry,
  side,
  market,
  then,
  thenOffered,
  price,
  capSet,
  short,
  refusals,
  onChange,
  onFocusChange,
}: {
  entry: WaitingEntry;
  side: Side;
  market: VenueMarket;
  then: Then;
  thenOffered: readonly Then[];
  price: string;
  capSet: boolean;
  short: string | null;
  refusals: Record<'trigger' | 'price', { id: string | undefined; says: ReactNode }>;
  onChange: (next: { kind?: EntryKind; trigger?: string; then?: Then; limit?: string }) => void;
  onFocusChange: (at: 'trigger' | 'price' | null) => void;
}) {
  const { t } = waitingEntryCopy.useCopy();
  const mark = market.mark.known ? market.mark.value : null;
  const fits = mark === null || refusals.trigger.id === undefined ? null : kindThatWaits(side, entry.price, mark);
  return (
    <div className="lt-stack-tight" data-testid="venue-waiting-entry" data-kind={entry.kind}>
      <p className="lt-note" data-testid="venue-waiting-entry-does">
        {t(`What ${entry.kind} ${side}`)}
      </p>
      <DecimalInput
        label={t('Trigger price')}
        value={entry.price}
        precision={STILL_REFUSED_PRECISION}
        tick={priceStepOf(market, entry.price)}
        min={market.tickSize}
        stepLabels={{ up: t('Trigger up'), down: t('Trigger down') }}
        data-testid="venue-trigger-price"
        hint={mark === null ? t('Mark unread') : t('Mark now', { mark: priceAtTick(mark, market.tickSize) })}
        aria-invalid={refusals.trigger.id ? true : undefined}
        aria-describedby={refusals.trigger.id}
        onFocus={() => onFocusChange('trigger')}
        onBlur={() => onFocusChange(null)}
        onValueChange={(trigger) => onChange({ trigger })}
      />
      {refusals.trigger.says}
      {fits !== null && fits !== entry.kind ? (
        <Button tone="secondary" size="sm" data-testid="venue-entry-other-kind" data-kind={fits} onClick={() => onChange({ kind: fits })}>
          {t(`Use ${fits}`)}
        </Button>
      ) : null}
      <Segmented
        oneTabStop
        label={t('Once triggered')}
        options={thenOffered.map((one) => ({ value: one, label: t(one === 'market' ? 'Market' : 'Limit') }))}
        value={then}
        onChange={(next) => onChange({ then: next })}
      />
      {then === 'limit' ? (
        <DecimalInput
          label={t('Limit price')}
          value={price}
          precision={STILL_REFUSED_PRECISION}
          tick={priceStepOf(market, price)}
          min={market.tickSize}
          stepLabels={{ up: t('Limit up'), down: t('Limit down') }}
          data-testid="venue-trigger-limit"
          aria-invalid={refusals.price.id ? true : undefined}
          aria-describedby={refusals.price.id}
          onFocus={() => onFocusChange('price')}
          onBlur={() => onFocusChange(null)}
          onValueChange={(limit) => onChange({ limit })}
        />
      ) : null}
      {refusals.price.says}
      <p className="lt-note" data-testid="venue-waiting-entry-then">
        {then === 'limit'
          ? t('Limit then')
          : price !== ''
            ? t(side === 'buy' ? 'Market buy worst' : 'Market sell worst', { price: fmtPrice(price, market.tickSize) })
            : t(capSet ? 'Market no worst' : 'Market no cap')}{' '}
        {t('Figures then')}
      </p>
      {short !== null ? (
        <p className="lt-note" role="status" data-testid="venue-waiting-entry-short">
          {t('Short then', { short })}
        </p>
      ) : null}
    </div>
  );
}

export function WaitingEntryRows({
  entry,
  intent,
  preview,
  market,
}: {
  entry: WaitingEntry;
  intent: OrderIntent;
  preview: VenuePreview;
  market: VenueMarket;
}) {
  const { t } = waitingEntryCopy.useCopy();
  const at = displayAmount;
  const quote = market.quoteAsset;
  const locked = preview.atTrigger?.locked;
  const rows = {
    when: ['Review when', t(waitsAbove(intent.side, entry.kind) ? 'Review rises' : 'Review falls', { price: at(entry.price), quote })],
    then: [
      'Review then',
      t(`Then ${intent.type} ${intent.side}`, {
        size: displayAmount(intent.amount),
        base: market.baseAsset,
        price: at(intent.price),
        quote,
      }),
    ],
    until: [
      'Review until',
      !locked?.known
        ? t('Until lock unread')
        : parseAmount(locked.value) === 0n
          ? t('Until nothing locked')
          : t('Until locked', { locked: amountAtStep(locked.value, preview.lock.asset), asset: preview.lock.asset }),
    ],
    estimates: ['Review estimates', t('Estimates value', { price: at(intent.price), quote })],
    short: ['Review short', t('Short value')],
    exits: ['Review exits', t('Exits value')],
  } as const;
  return (
    <>
      {Object.entries(rows).map(([line, [label, says]]) => (
        <div key={line}>
          <dt>{t(label)}</dt>
          <dd data-line={`entry-${line}`}>{says}</dd>
        </div>
      ))}
    </>
  );
}
