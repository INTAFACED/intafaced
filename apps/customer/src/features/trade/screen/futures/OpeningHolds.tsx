import { useState } from 'react';
import { leverageTimes } from '../../venue-api';
import { DailyLossConfirm } from '../../risk/DailyLossParts';
import { advisoryReached, coolDownWarns, type CoolDownView, type CountedDailyLoss } from '../../risk/daily-loss-source';
import { CooldownConfirm } from '../../risk/CooldownParts';
import type { ProjectedVenueTier } from './venue-risk-logic';
import { VenueTierConfirm } from './VenueTierConfirm';

export function useOpeningHolds({
  symbol,
  reduceOnly,
  tier,
  leverageBps,
  dailyLoss,
  coolDown = null,
}: {
  symbol: string;
  reduceOnly: boolean;
  tier: ProjectedVenueTier | null;
  leverageBps: number | null;
  dailyLoss: CountedDailyLoss | null;
  coolDown?: CoolDownView | null;
}) {
  const [tierAccepted, setTierAccepted] = useState(false);
  const [lossAccepted, setLossAccepted] = useState(false);
  const [coolAccepted, setCoolAccepted] = useState(false);
  const needsTier = tier?.confirmRequired === true;
  const needsLoss = !reduceOnly && advisoryReached(dailyLoss) !== null;
  const coolWarn = reduceOnly ? null : coolDownWarns(coolDown);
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
      {coolWarn ? <CooldownConfirm view={coolWarn} accepted={coolAccepted} onAccept={setCoolAccepted} /> : null}
    </>
  );
  return { ticks, waits: (needsTier && !tierAccepted) || (needsLoss && !lossAccepted) || (coolWarn !== null && !coolAccepted) };
}
