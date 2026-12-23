import { Checkbox } from '@intafaced/ui/lit';
import { venueRiskCopy } from './venue-risk-copy';
import { percentOf, type ProjectedVenueTier } from './venue-risk-logic';
import { deskName } from '../../venue/desk-name';

export function TierWaits({ venue }: { venue: string }) {
  const { t } = venueRiskCopy.useCopy();
  return (
    <p role="status" className="lt-callout" data-testid="venue-tier-waits">
      {t('Tier positions unread', { venue })}
    </p>
  );
}

export function VenueTierConfirm({
  symbol,
  tier,
  leverageTimes,
  accepted,
  onAccept,
}: {
  symbol: string;
  tier: ProjectedVenueTier;
  leverageTimes: number | null;
  accepted: boolean;
  onAccept: (checked: boolean) => void;
}) {
  const { t } = venueRiskCopy.useCopy();
  const rate = percentOf(tier.maintenanceRate);
  const maxLeverage = String(tier.maxLeverageBps / 10_000);
  return (
    <section aria-label={t('Tier confirm title')} data-testid="venue-tier-confirm" className="lt-callout lt-stack-tight">
      <h3 className="lt-strong">{t('Tier confirm heading', { tier: String(tier.projected) })}</h3>
      <p>
        {tier.current === null
          ? t('Tier confirm opens', { tier: String(tier.projected) })
          : t('Tier confirm moves', { from: String(tier.current), tier: String(tier.projected) })}
      </p>
      <p>{t('Tier confirm rate', { tier: String(tier.projected), rate, symbol: deskName(symbol) })}</p>
      {leverageTimes === null ? null : (
        <p>
          {t('Tier confirm leverage', {
            leverage: String(leverageTimes),
            tier: String(tier.projected),
            maxLeverage,
            symbol: deskName(symbol),
          })}
        </p>
      )}
      <Checkbox checked={accepted} onCheckedChange={(checked) => onAccept(checked)}>
        {t('Tier confirm accept', { tier: String(tier.projected) })}
      </Checkbox>
    </section>
  );
}
