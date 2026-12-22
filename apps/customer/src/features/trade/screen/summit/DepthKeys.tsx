import { Minus, Plus } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { fractionDigits } from '../../../../data/decimal';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { depthCopy } from './depth-copy';
import { UNKNOWN, displayAmount } from './depth-reads';

const typedSize = (size: string) => (/^\d+(\.\d+)?$/.test(size.trim()) ? parseAmount(size.trim()) : null);

export function DepthKeys({
  market,
  size,
  setSize,
  words,
  toTicket,
  inOneRow,
  limit,
  children,
}: {
  market: VenueMarket;
  size: string;
  setSize: (next: string) => void;
  words: { buy: string; sell: string };
  toTicket: (side: 'buy' | 'sell') => void;
  inOneRow: boolean;
  limit?: { at: string | null; press: () => void };
  children: React.ReactNode;
}) {
  const { t } = depthCopy.useCopy();
  const lot = parseAmount(market.lotSize);
  const typed = typedSize(size);
  const step = (by: bigint) => {
    const next = (typed ?? 0n) + by * lot;
    setSize(formatAmount(next < lot ? lot : next));
  };
  const base = market.baseAsset;
  const names =
    market.kind === 'spot'
      ? ({ buy: 'Ticket buy', sell: 'Ticket sell' } as const)
      : ({ buy: 'Ticket long', sell: 'Ticket short' } as const);
  const side = (pick: 'buy' | 'sell') => (
    <Button
      tone={pick === 'buy' ? 'up' : 'down'}
      size="sm"
      aria-label={t(names[pick], { symbol: market.symbol })}
      data-testid={pick === 'buy' ? 'perps-book-long' : 'perps-book-short'}
      onClick={() => toTicket(pick)}
    >
      {words[pick]}
    </Button>
  );
  const chars: React.CSSProperties & Record<`--${string}`, number> = { '--dp-chars': Math.max(size.length, 1) };
  const stepper = (
    <span className="dp-size" data-testid="perps-book-size">
      <Button
        tone="quiet"
        size="sm"
        aria-label={t('Less size', { base })}
        disabled={typed !== null && typed <= lot}
        onClick={() => step(-1n)}
      >
        <Minus aria-hidden="true" size={14} />
      </Button>
      <span className="dp-size-value" style={chars}>
        <DecimalInput
          aria-label={t('Order size', { base })}
          value={size}
          onValueChange={setSize}
          precision={fractionDigits(market.lotSize) ?? 0}
          tick={market.lotSize}
          min={market.lotSize}
        />
        <span aria-hidden="true">{base}</span>
      </span>
      <Button tone="quiet" size="sm" aria-label={t('More size', { base })} onClick={() => step(1n)}>
        <Plus aria-hidden="true" size={14} />
      </Button>
    </span>
  );
  return (
    <div
      className="dp-keys"
      role="group"
      aria-label={t('Order size', { base })}
      data-in-one-row={inOneRow || undefined}
      data-testid="perps-book-sides"
    >
      {inOneRow ? null : stepper}
      {side('buy')}
      {inOneRow ? stepper : null}
      {side('sell')}
      {children}
      {limit ? (
        <Button
          tone="up"
          size="sm"
          className="dp-limit"
          data-testid="perps-book-long-limit"
          aria-label={
            limit.at === null
              ? undefined
              : t(market.kind === 'spot' ? 'Ticket buy limit' : 'Ticket long limit', {
                  symbol: market.symbol,
                  price: displayAmount(limit.at),
                })
          }
          title={limit.at === null ? t('Limit unread') : undefined}
          disabled={limit.at === null}
          onClick={limit.press}
        >
          {t(market.kind === 'spot' ? 'Buy limit key' : 'Long limit key')}
          <span data-testid="perps-book-long-limit-price">{limit.at === null ? UNKNOWN : displayAmount(limit.at)}</span>
        </Button>
      ) : null}
    </div>
  );
}
