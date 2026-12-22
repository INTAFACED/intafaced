import { num } from '../../../../data/figures';
import type { StopLost } from './stop-cover';
import { venueProtectCopy } from './venue-protect-copy';

export function LostStops({ lost, unitOf = (symbol) => symbol }: { lost: readonly StopLost[]; unitOf?: (symbol: string) => string }) {
  const { t } = venueProtectCopy.useCopy();
  return lost.map(({ position, covers }) => {
    const unit = unitOf(position.symbol);
    const of = { side: t(`side_${position.side}`), size: `${num.exact(position.size)} ${unit}` };
    return (
      <p
        key={position.symbol}
        className="lt-callout lt-callout-bad"
        role="alert"
        data-testid="leaves-less-stop"
        data-symbol={position.symbol}
        data-covers={covers ?? '0'}
      >
        {covers === null ? t('Cancel leaves no stop', of) : t('Cancel leaves part stop', { ...of, covers: `${num.exact(covers)} ${unit}` })}
      </p>
    );
  });
}
