import { useOnDesk } from '../summit/on-desk';
import { displayCents } from '../../../../shared/money';
import { DeskRisk } from './DeskRisk';
import { useBalance, useDeskView } from './desk-view';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../venue-api';
import { onDesk, signedText } from './signed';
import { futuresVenueCopy } from './venue-copy';
import { riskOf, type NetAt, type Uncovered, type Unknown, type WhyUnknown } from './risk-strip';

const UNKNOWN_WORDS = {
  fees: 'After fees unknown',
  history: 'After fees unknown history',
  size: 'Exit size unknown',
  overlap: 'Exits overlap',
} as const;

interface RiskStripProps {
  positions: readonly VenuePosition[];
  orders: readonly VenueOrder[] | null;
  protections?: readonly ProtectionView[] | null;
  ordersFailed?: boolean;
  quote: string;
  netAt: NetAt;
  whyUnknown?: WhyUnknown;
}

export function RiskStrip({ quote, ordersFailed = false, protections = null, ...rest }: RiskStripProps) {
  return useOnDesk() ? (
    <DeskRisk {...rest} protections={protections} ordersFailed={ordersFailed} />
  ) : (
    <PhoneRisk {...rest} quote={quote} ordersFailed={ordersFailed} />
  );
}

function PhoneRisk({ positions, orders, ordersFailed, quote, netAt, whyUnknown }: RiskStripProps) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  if (positions.length === 0) return null;
  const r = riskOf(positions, orders, netAt, whyUnknown);
  const money = (value: string) => {
    const cents = displayCents(value);
    return shown(`${onDesk(signedText(cents), `${value.startsWith('-') || value === '0' ? '' : '+'}${cents}`)} ${quote}`);
  };
  const figure = (value: string, testid: string, part: readonly Uncovered[] = []) => (
    <dd
      data-testid={testid}
      data-value={hideBalances ? undefined : value}
      data-sign={hideBalances ? undefined : value.startsWith('-') ? 'down' : value === '0' ? 'flat' : 'up'}
      data-covers={part.length > 0 ? 'part' : 'whole'}
    >
      {money(value)}
      {part.length > 0 ? (
        <span data-testid={`${testid}-part`}>
          {' · '}
          {part
            .map((u) => t('Exits cover part', { covers: shown(u.covers), of: shown(u.of), symbol: u.symbol, rest: shown(u.rest) }))
            .join('; ')}
        </span>
      ) : null}
    </dd>
  );
  const unknown = (testid: string, why: Unknown | null) => (
    <dd data-testid={testid} data-value="" data-unknown={why ?? 'fees'}>
      {why === 'orders' ? t(ordersFailed ? 'Exits unread failed' : 'Exits unread waiting') : t(UNKNOWN_WORDS[why ?? 'fees'])}
    </dd>
  );
  const note = (
    <p className="xd-risk-note">
      {t('After fees')} · {t('Positions open', { count: String(r.count) })}
      {r.noStop.length > 0 ? (
        <>
          {' '}
          · <span data-testid="venue-risk-no-stop">{t('No stop on', { symbols: r.noStop.join(', ') })}</span>
        </>
      ) : null}
      {r.noTarget.length > 0 && r.noTarget.length < r.count ? (
        <>
          {' '}
          · <span data-testid="venue-risk-no-target">{t('No target on', { symbols: r.noTarget.join(', ') })}</span>
        </>
      ) : null}
    </p>
  );
  return (
    <section className="xd-risk" aria-label={t('Risk now')} data-testid="venue-risk-strip">
      <dl>
        <div>
          <dt>{t('Open result')}</dt>
          {r.open === null ? unknown('venue-risk-open', r.unknownBecause.open) : figure(r.open, 'venue-risk-open')}
        </div>
        <div>
          <dt>{t('If every stop hits')}</dt>
          {r.noStop.length > 0 ? (
            <dd data-testid="venue-risk-stops" data-value="">
              {r.noStop.length === r.count ? t('None set') : t('No stop named', { symbols: r.noStop.join(', ') })}
            </dd>
          ) : r.ifStops === null ? (
            unknown('venue-risk-stops', r.unknownBecause.ifStops)
          ) : (
            figure(r.ifStops, 'venue-risk-stops', r.stopsPart)
          )}
        </div>
        <div>
          <dt>{t('If every target hits')}</dt>
          {orders !== null && r.noTarget.length === r.count ? (
            <dd data-testid="venue-risk-targets" data-value="">
              {t('None set')}
            </dd>
          ) : r.ifTargets === null ? (
            unknown('venue-risk-targets', r.unknownBecause.ifTargets)
          ) : (
            figure(r.ifTargets, 'venue-risk-targets', r.targetsPart)
          )}
        </div>
      </dl>
      {note}
    </section>
  );
}
