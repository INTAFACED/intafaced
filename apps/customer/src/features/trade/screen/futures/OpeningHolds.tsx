import { useState } from 'react';
import { leverageTimes } from '../../venue-api';
import { DailyLossConfirm } from '../../risk/DailyLossParts';
import { advisoryReached, type CountedDailyLoss } from '../../risk/daily-loss-source';
import type { ProjectedVenueTier } from './venue-risk-logic';
import { VenueTierConfirm } from './VenueTierConfirm';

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
