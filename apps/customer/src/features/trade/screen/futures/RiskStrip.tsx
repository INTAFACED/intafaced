import { useSummit } from '../summit/summit-context';
import { Fragment } from 'react';
import { displayAmount, displayCents } from '../../../../shared/money';
import { useBalance, useDeskView } from './desk-view';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../venue-api';
import { onDesk, signedText } from './signed';
import { futuresVenueCopy } from './venue-copy';
import { riskOf, type NetAt, type Uncovered, type Unknown, type WhyUnknown } from './risk-strip';
import { coverNow } from './stop-cover';
import { stopCoverCopy } from './stop-cover-copy';

const UNKNOWN_WORDS = {
  fees: 'After fees unknown',
  history: 'After fees unknown history',
  size: 'Exit size unknown',
  overlap: 'Exits overlap',
} as const;

export function RiskStrip({
  positions,
  orders,
  protections = [],
  ordersFailed = false,
  quote,
  netAt,
  whyUnknown,
}: {
  positions: readonly VenuePosition[];
  orders: readonly VenueOrder[] | null;
  protections?: readonly ProtectionView[] | null;
  ordersFailed?: boolean;
  quote: string;
  netAt: NetAt;
  whyUnknown?: WhyUnknown;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const c = stopCoverCopy.useCopy().t;
  const shown = useBalance();
  const summit = useSummit();
  const { hideBalances } = useDeskView();
  if (positions.length === 0) return null;
  const r = riskOf(positions, orders, netAt, whyUnknown);
  const covers = summit ? positions.map((p) => ({ symbol: p.symbol, cover: coverNow(p, { orders, protections }) })) : [];
  const noStop = summit ? covers.flatMap(({ symbol, cover }) => (cover.kind === 'held' && cover.covers === '0' ? [symbol] : [])) : r.noStop;
  const partly = covers.flatMap(({ symbol, cover }) =>
    cover.kind === 'held' && cover.covers !== '0' && cover.bare !== '0' ? [{ symbol, covers: cover.covers, of: cover.holds }] : [],
  );
  const unread = covers.flatMap(({ symbol, cover }) => (cover.kind === 'unknown' ? [symbol] : []));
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
      {noStop.length > 0 ? (
        <>
          {' '}
          · <span data-testid="venue-risk-no-stop">{t('No stop on', { symbols: noStop.join(', ') })}</span>
        </>
      ) : null}
      {partly.map(({ symbol, covers, of }) => (
        <Fragment key={symbol}>
          {' '}
          ·{' '}
          <span data-testid="venue-risk-part-stop">
            {c('Partly covered on', { covers: shown(displayAmount(covers)), of: shown(displayAmount(of)), symbol })}
          </span>
        </Fragment>
      ))}
      {unread.length > 0 ? (
        <>
          {' '}
          · <span data-testid="venue-risk-stops-unread">{c('Cover unread on', { symbols: unread.join(', ') })}</span>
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
          <dt aria-label={summit ? t('If every stop hits') : undefined}>{t(summit ? 'Stops compact' : 'If every stop hits')}</dt>
          {noStop.length > 0 ? (
            <dd data-testid="venue-risk-stops" data-value="">
              {noStop.length === r.count ? t('None set') : t('No stop named', { symbols: noStop.join(', ') })}
            </dd>
          ) : orders !== null && unread.length > 0 ? (
            <dd data-testid="venue-risk-stops" data-value="" data-unknown="stops">
              {c('Unknown')}
            </dd>
          ) : r.ifStops === null ? (
            unknown('venue-risk-stops', r.unknownBecause.ifStops ?? (r.noStop.length > 0 ? 'size' : null))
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
          <summary data-unprotected={noStop.length + partly.length > 0 || undefined}>
            {noStop.length > 0 && partly.length > 0
              ? c('Short of cover', { none: String(noStop.length), part: String(partly.length) })
              : noStop.length > 0
                ? t('Missing stops', { count: noStop.length })
                : partly.length > 0
                  ? c('Partly covered', { count: partly.length })
                  : unread.length > 0
                    ? c('Open unread', { count: String(r.count) })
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
