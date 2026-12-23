import { Fragment } from 'react';
import { useSummit } from '../summit/summit-context';
import { displayCents } from '../../../../shared/money';
import { useBalance, useDeskView } from './desk-view';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { deskName } from '../../venue/desk-name';
import { onDesk, signedText } from './signed';
import { futuresVenueCopy } from './venue-copy';
import { riskOf, type NetAt, type Uncovered, type Unknown, type WhyUnknown } from './risk-strip';

const UNKNOWN_WORDS = {
  fees: 'After fees unknown',
  history: 'After fees unknown history',
  size: 'Exit size unknown',
  overlap: 'Exits overlap',
} as const;

const WEAK_STOPS = [
  ['late', 'Late stop on'],
  ['limit', 'Limit stop on'],
  ['unsure', 'Unsure stop on'],
] as const;

export function RiskStrip({
  positions,
  orders,
  ordersFailed = false,
  quote,
  netAt,
  whyUnknown,
}: {
  positions: readonly VenuePosition[];
  orders: readonly VenueOrder[] | null;
  ordersFailed?: boolean;
  quote: string;
  netAt: NetAt;
  whyUnknown?: WhyUnknown;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  const summit = useSummit();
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
            .map((u) =>
              t('Exits cover part', { covers: shown(u.covers), of: shown(u.of), symbol: deskName(u.symbol), rest: shown(u.rest) }),
            )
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
  const names = (symbols: readonly string[]) => symbols.map(deskName).join(', ');
  const weak = WEAK_STOPS.filter(([worth]) => r.weakStops[worth].length > 0);
  const bare = r.noStop.filter((symbol) => !weak.some(([worth]) => r.weakStops[worth].includes(symbol)));
  const note = (
    <p className="xd-risk-note">
      {t('After fees')} · {t('Positions open', { count: String(r.count) })}
      {bare.length > 0 ? (
        <>
          {' '}
          · <span data-testid="venue-risk-no-stop">{t('No stop on', { symbols: names(bare) })}</span>
        </>
      ) : null}
      {weak.map(([worth, words]) => (
        <Fragment key={worth}>
          {' '}
          · <span data-testid={`venue-risk-${worth}-stop`}>{t(words, { symbols: names(r.weakStops[worth]) })}</span>
        </Fragment>
      ))}
      {r.noTarget.length > 0 && r.noTarget.length < r.count ? (
        <>
          {' '}
          · <span data-testid="venue-risk-no-target">{t('No target on', { symbols: r.noTarget.map(deskName).join(', ') })}</span>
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
          <dt aria-label={summit ? t('If every stop hits') : undefined}>{t(summit ? 'Stops compact' : 'If every stop hits')}</dt>
          {r.noStop.length > 0 ? (
            <dd data-testid="venue-risk-stops" data-value="">
              {r.noStop.length === r.count
                ? t(weak.length > 0 ? 'None firm' : 'None set')
                : t(weak.length > 0 ? 'No firm stop named' : 'No stop named', { symbols: names(r.noStop) })}
            </dd>
          ) : r.ifStops === null ? (
            unknown('venue-risk-stops', r.unknownBecause.ifStops)
          ) : (
            figure(r.ifStops, 'venue-risk-stops', r.stopsPart)
          )}
        </div>
        <div>
          <dt aria-label={summit ? t('If every target hits') : undefined}>{t(summit ? 'Targets compact' : 'If every target hits')}</dt>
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
      {summit ? (
        <details className="sm-risk-info">
          <summary data-unprotected={r.noStop.length > 0 || undefined}>
            {r.noStop.length > 0
              ? t(weak.length > 0 ? 'Missing firm stops' : 'Missing stops', { count: r.noStop.length })
              : t('Positions open', { count: String(r.count) })}
          </summary>
          {note}
        </details>
      ) : (
        note
      )}
    </section>
  );
}
