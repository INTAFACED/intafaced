import type { Ref } from 'react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount } from '../../../shared/money';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import { TestMark, type RunAction } from '../../../features/trade/venue/VenueKit';
import { futuresVenueCopy } from './venue-copy';
import { FlattenHold, type FlattenHoldHandle } from './VenueFlatten';
import { RiskStrip } from './RiskStrip';
import type { NetAt, WhyUnknown } from './risk-strip';
import type { BreakevenNote } from './use-breakeven';
import { closeWorstPrice } from './VenueBlotter';

/** What the top row takes; its contract list and its risk row each read their own part of it. */
export interface VenueTopRowProps {
  status: VenueUp;
  perps: VenueMarket[];
  market: VenueMarket;
  onChoose: (symbol: string) => void;
  owner: string | null;
  /** Null while the venue's positions read has no answer: the flatten hold then counts nothing and holds back. */
  positions: VenuePosition[] | null;
  orders: VenueOrder[];
  netAt: NetAt;
  whyUnknown: WhyUnknown;
  breakevenNote: BreakevenNote | null;
  run: RunAction;
  heldKey: (venueClientOrderId: string) => string | undefined;
  onSettled: () => void;
  /** The flatten hold's start and let-go, for the perp desk's F key. */
  flattenHold?: Ref<FlattenHoldHandle>;
}

/**
 * The perps desk's top row: the contracts to pick from, each with its mark, then the risk strip with the breakeven note
 * and the flatten hold beside it. The new perp desk (/trade/perps) docks the two halves apart: the contracts in its
 * markets column, the risk row in its account panel.
 */
export function VenueTopRow(props: VenueTopRowProps) {
  return (
    <div className="xd-top">
      <VenueContractList {...props} />
      <VenueRiskRow {...props} />
    </div>
  );
}

/** The contracts to pick from, each with its mark, and one TEST mark for the list. */
function VenueContractList({ status, perps, market, onChoose }: VenueTopRowProps) {
  const { t } = futuresVenueCopy.useCopy();
  return (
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
  );
}

/** The risk strip, the breakeven note and the flatten hold. */
export function VenueRiskRow({
  status,
  perps,
  market,
  owner,
  positions,
  orders,
  netAt,
  whyUnknown,
  breakevenNote,
  run,
  heldKey,
  onSettled,
  flattenHold,
}: VenueTopRowProps) {
  return (
    <div className="xd-risk-row">
      <RiskStrip positions={positions ?? []} orders={orders} quote={market.quoteAsset} netAt={netAt} whyUnknown={whyUnknown} />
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
          handle={flattenHold}
        />
      ) : null}
    </div>
  );
}
