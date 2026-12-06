import { useState } from 'react';
import { leverageTimes } from '../../../features/trade/venue-api';
import { DailyLossConfirm } from '../../../features/trade/risk/DailyLossParts';
import { advisoryReached, type CountedDailyLoss } from '../../../features/trade/risk/daily-loss-source';
import type { ProjectedVenueTier } from './venue-risk-logic';
import { VenueTierConfirm } from './VenueTierConfirm';

/**
 * The ticks an opening order waits for at Confirm on the split and routed reviews, the same the single review asks: the
 * margin tier it moves into (J-derivatives-02 #6), and "open it anyway" past an advisory daily loss limit
 * (J-derivatives-35). A reduce-only order is never held by the daily loss limit. Each review starts unticked.
 */
export function useOpeningHolds({
  symbol,
  reduceOnly,
  tier,
  leverageBps,
  dailyLoss,
}: {
  symbol: string;
  reduceOnly: boolean;
  tier: ProjectedVenueTier | null;
  /** The account's leverage on the market, as the review's preview reads it; null when the preview has none. */
  leverageBps: number | null;
  dailyLoss: CountedDailyLoss | null;
}) {
  const [tierAccepted, setTierAccepted] = useState(false);
  const [lossAccepted, setLossAccepted] = useState(false);
  const needsTier = tier?.confirmRequired === true;
  const needsLoss = !reduceOnly && advisoryReached(dailyLoss) !== null;
  const ticks = (
    <>
      {needsTier && tier ? (
        <VenueTierConfirm
          symbol={symbol}
          tier={tier}
          leverageTimes={leverageBps === null ? null : leverageTimes(leverageBps)}
          accepted={tierAccepted}
          onAccept={setTierAccepted}
        />
      ) : null}
      {needsLoss && dailyLoss ? <DailyLossConfirm view={dailyLoss} accepted={lossAccepted} onAccept={setLossAccepted} /> : null}
    </>
  );
  return { ticks, waits: (needsTier && !tierAccepted) || (needsLoss && !lossAccepted) };
}
