import { useState } from 'react';
import { leverageTimes } from '../../venue-api';
import { DailyLossConfirm } from '../../risk/DailyLossParts';
import {
  advisoryReached,
  coolDownWarns,
  tradeLimitWarns,
  type CoolDownView,
  type CountedDailyLoss,
  type TradeLimitView,
} from '../../risk/daily-loss-source';
import { CooldownConfirm } from '../../risk/CooldownParts';
import { TradeLimitConfirm } from '../../risk/TradeLimitParts';
import type { ProjectedVenueTier } from './venue-risk-logic';
import { TierWaits, VenueTierConfirm } from './VenueTierConfirm';

/** A tick is for the margin tier it was given for: a renewed review that lands in another tier asks again. */
export function useTierTick(tier: ProjectedVenueTier | null, leverageBps: number | null) {
  const [acceptedFor, setAcceptedFor] = useState<string | null>(null);
  const asked = tier && `${tier.current}:${tier.projected}:${tier.maxLeverageBps}:${leverageBps}`;
  return {
    accepted: asked !== null && acceptedFor === asked,
    accept: (on: boolean) => setAcceptedFor(on ? asked : null),
    clear: () => setAcceptedFor(null),
  };
}

export function useOpeningHolds({
  symbol,
  venue,
  reduceOnly,
  tier,
  leverageBps,
  dailyLoss,
  coolDown = null,
  tradeLimit = null,
}: {
  symbol: string;
  venue: string;
  reduceOnly: boolean;
  tier: ProjectedVenueTier | 'unread' | null;
  leverageBps: number | null;
  dailyLoss: CountedDailyLoss | null;
  coolDown?: CoolDownView | null;
  tradeLimit?: TradeLimitView | null;
}) {
  const tierTick = useTierTick(tier === 'unread' ? null : tier, leverageBps);
  const [lossAccepted, setLossAccepted] = useState(false);
  const [coolAccepted, setCoolAccepted] = useState(false);
  const [tradesAccepted, setTradesAccepted] = useState(false);
  const needsTier = tier !== null && tier !== 'unread' && tier.confirmRequired;
  const needsLoss = !reduceOnly && advisoryReached(dailyLoss) !== null;
  const coolWarn = reduceOnly ? null : coolDownWarns(coolDown);
  const tradesWarn = reduceOnly ? null : tradeLimitWarns(tradeLimit);
  const ticks = (
    <>
      {tier === 'unread' ? <TierWaits venue={venue} /> : null}
      {needsTier ? (
        <VenueTierConfirm
          symbol={symbol}
          tier={tier}
          leverageTimes={leverageBps === null ? null : leverageTimes(leverageBps)}
          accepted={tierTick.accepted}
          onAccept={tierTick.accept}
        />
      ) : null}
      {needsLoss && dailyLoss ? <DailyLossConfirm view={dailyLoss} accepted={lossAccepted} onAccept={setLossAccepted} /> : null}
      {coolWarn ? <CooldownConfirm view={coolWarn} accepted={coolAccepted} onAccept={setCoolAccepted} /> : null}
      {tradesWarn ? <TradeLimitConfirm view={tradesWarn} accepted={tradesAccepted} onAccept={setTradesAccepted} /> : null}
    </>
  );
  return {
    ticks,
    /** Something here has to be ticked, or was. */
    asks: needsTier || needsLoss || coolWarn !== null || tradesWarn !== null,
    waits:
      tier === 'unread' ||
      (needsTier && !tierTick.accepted) ||
      (needsLoss && !lossAccepted) ||
      (coolWarn !== null && !coolAccepted) ||
      (tradesWarn !== null && !tradesAccepted),
  };
}
