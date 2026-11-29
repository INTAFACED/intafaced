import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../shared/money';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import { TestMark, type RunAction } from '../../../features/trade/venue/VenueKit';
import { futuresVenueCopy } from './venue-copy';
import { FlattenHold } from './VenueFlatten';
import { RiskStrip } from './RiskStrip';
import type { NetAt } from './risk-strip';
import type { BreakevenNote } from './use-breakeven';
import { closeWorstPrice } from './VenueBlotter';

/**
 * The perps desk's top row: the contracts to pick from, each with its mark, then the risk strip with the breakeven note
 * and the flatten hold beside it.
 */
export function VenueTopRow({
  status,
  perps,
  market,
  onChoose,
  owner,
  positions,
  orders,
  netAt,
  breakevenNote,
  run,
  heldKey,
  onSettled,
}: {
  status: VenueUp;
  perps: VenueMarket[];
  market: VenueMarket;
  onChoose: (symbol: string) => void;
  owner: string | null;
  positions: VenuePosition[];
  orders: VenueOrder[];
  netAt: NetAt;
  breakevenNote: BreakevenNote | null;
  run: RunAction;
  heldKey: (venueClientOrderId: string) => string | undefined;
  onSettled: () => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  return (
    <div className="xd-top">
      <ul className="xd-contracts" aria-label={t('Contracts')} data-testid="venue-contract-list">
        {perps.map((m) => (
          <li key={m.symbol}>
            <Button
              tone="secondary"
              aria-pressed={m.symbol === market.symbol}
              aria-label={t('Contract on venue', { symbol: m.symbol, venue: status.venue.displayName })}
              onClick={() => onChoose(m.symbol)}
            >
              <span className="xd-tile-symbol">{m.symbol}</span>
              <span className="lt-num xd-tile-price">{m.mark.known ? displayAmount(m.mark.value) : '—'}</span>
            </Button>
          </li>
        ))}
        {/* One TEST mark for the whole list, not one per contract. */}
        <li>
          <TestMark test={status.test} />
        </li>
      </ul>
      <div className="xd-risk-row">
        <RiskStrip positions={positions} orders={orders} quote={market.quoteAsset} netAt={netAt} />
        {breakevenNote ? (
          <p
            className={breakevenNote.tone === 'good' ? 'lt-note lt-note-good' : 'lt-note lt-note-bad'}
            role="status"
            data-testid="breakeven-note"
            data-tone={breakevenNote.tone}
            data-code={breakevenNote.code ?? undefined}
          >
            {breakevenNote.text}
          </p>
        ) : null}
        {owner ? (
          <FlattenHold
            positions={positions}
            orders={orders}
            markets={perps}
            owner={owner}
            run={run}
            closeSlippageBps={status.closeSlippageBps ?? null}
            closeWorst={closeWorstPrice}
            cancelsPerAction={status.cancelsPerAction ?? null}
            heldKey={heldKey}
            venueName={status.venue.displayName}
            onSettled={onSettled}
          />
        ) : null}
      </div>
    </div>
  );
}
