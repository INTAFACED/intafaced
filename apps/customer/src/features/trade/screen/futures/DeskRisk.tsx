import { ChevronRight, TriangleAlert } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount, displayCents } from '../../../../shared/money';
import type { ProtectionView, VenueOrder, VenuePosition } from '../../venue-api';
import { askForPosition } from './asked-row';
import { useBalance, useDeskView } from './desk-view';
import { Explained } from './explained';
import { positionCopy } from './position-copy';
import { riskOf, type NetAt, type Uncovered, type Unknown, type WhyUnknown } from './risk-strip';
import { signedText } from './signed';
import { coverNow } from './stop-cover';
import { stopCoverCopy } from './stop-cover-copy';
import { futuresVenueCopy } from './venue-copy';
import { WhyKey } from './WhyKey';

const WHY_UNKNOWN = {
  fees: 'Why fees',
  history: 'Why history',
  size: 'Why size',
  overlap: 'Why overlap',
  stops: 'Why stops',
} as const;

type Line =
  | { readonly value: string; readonly part: readonly string[] }
  | { readonly unknown: Unknown | 'stops' }
  | { readonly none: 'all' | 'some' };

export function DeskRisk({
  positions,
  orders,
  protections,
  ordersFailed,
  netAt,
  whyUnknown,
}: {
  positions: readonly VenuePosition[];
  orders: readonly VenueOrder[] | null;
  protections: readonly ProtectionView[] | null;
  ordersFailed: boolean;
  netAt: NetAt;
  whyUnknown?: WhyUnknown;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const c = stopCoverCopy.useCopy().t;
  const pos = positionCopy.useCopy().t;
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  if (positions.length === 0) return null;
  const r = riskOf(positions, orders, netAt, whyUnknown);
  const covered = positions.map((position) => ({ position, cover: coverNow(position, { orders, protections }) }));
  const missing = covered.flatMap(({ position, cover }) => (cover.kind === 'held' && cover.covers === '0' ? [position] : []));
  const partly = covered.flatMap(({ position, cover }) =>
    cover.kind === 'held' && cover.covers !== '0' && cover.bare !== '0'
      ? [{ symbol: position.symbol, covers: shown(displayAmount(cover.covers)), of: shown(displayAmount(cover.holds)) }]
      : [],
  );
  const unread = orders !== null && covered.some(({ cover }) => cover.kind === 'unknown');
  const covers = (part: readonly Uncovered[]) =>
    part.map((u) => t('Exits cover part', { covers: shown(u.covers), of: shown(u.of), symbol: u.symbol, rest: shown(u.rest) }));
  const totalOf = (value: string | null, why: Unknown | null, part: readonly string[] = []): Line =>
    value === null ? { unknown: why ?? 'fees' } : { value, part };
  const stops: Line = unread
    ? { unknown: 'stops' }
    : r.noStop.length > 0
      ? { none: missing.length === r.count ? 'all' : 'some' }
      : totalOf(r.ifStops, r.unknownBecause.ifStops, covers(r.stopsPart));
  const targets: Line =
    orders !== null && r.noTarget.length === r.count
      ? { none: 'all' }
      : totalOf(r.ifTargets, r.unknownBecause.ifTargets, [
          ...covers(r.targetsPart),
          ...(r.noTarget.length > 0 ? [t('No target on', { symbols: r.noTarget.join(', ') })] : []),
        ]);
  const lines: readonly [name: string, spoken: string | undefined, id: string, line: Line][] = [
    [t('Open result'), undefined, 'venue-risk-open', totalOf(r.open, r.unknownBecause.open)],
    [t('Stops compact'), t('If every stop hits'), 'venue-risk-stops', stops],
    [t('Targets compact'), t('If every target hits'), 'venue-risk-targets', targets],
  ];
  const whyOf = (why: Unknown | 'stops') => (why === 'orders' ? t(ordersFailed ? 'Why failed' : 'Why waiting') : t(WHY_UNKNOWN[why]));
  return (
    <section className="ac-risk" aria-label={t('Risk now')} data-testid="venue-risk-strip">
      <dl className="ac-rows">
        {lines.map(([name, spoken, id, line]) => (
          <div key={id} className="ac-row">
            <dt aria-label={spoken}>
              <Explained words={'value' in line ? t('After fees') : null}>{name}</Explained>
            </dt>
            {'value' in line ? (
              <dd
                data-testid={id}
                data-value={hideBalances ? undefined : line.value}
                data-sign={hideBalances ? undefined : line.value.startsWith('-') ? 'down' : line.value === '0' ? 'flat' : 'up'}
                data-covers={line.part.length > 0 ? 'part' : 'whole'}
              >
                {line.part.length > 0 ? <small>{t('Partial total')}</small> : null}
                <span>{shown(signedText(displayCents(line.value)))}</span>
                {line.part.length > 0 ? <WhyKey label={t('About figure', { name })}>{line.part.join('; ')}</WhyKey> : null}
              </dd>
            ) : 'unknown' in line ? (
              <dd data-testid={id} data-value="" data-unknown={line.unknown}>
                <span>{t('Unknown figure')}</span>
                <WhyKey label={t('About figure', { name })}>{whyOf(line.unknown)}</WhyKey>
              </dd>
            ) : (
              <dd data-testid={id} data-value="">
                {t(line.none === 'all' ? 'None set' : 'Incomplete')}
              </dd>
            )}
          </div>
        ))}
      </dl>
      {missing.length + partly.length > 0 ? (
        <details className="ac-missing" data-testid={missing.length > 0 ? 'venue-risk-no-stop' : 'venue-risk-part-stop'}>
          <summary>
            <TriangleAlert size={13} aria-hidden="true" />
            <span>
              {partly.length === 0
                ? t('Missing stops', { count: missing.length })
                : missing.length === 0
                  ? c('Partly covered', { count: partly.length })
                  : c('Short of cover', { none: String(missing.length), part: String(partly.length) })}
            </span>
            <ChevronRight size={12} aria-hidden="true" />
          </summary>
          <ul>
            {missing.map((p) => (
              <li key={p.symbol}>
                <Button tone="bare" aria-label={t('Go to position', { symbol: p.symbol })} onClick={() => askForPosition(p.symbol)}>
                  <span>{p.symbol}</span>
                  <span data-side={p.side}>
                    {t(`side_${p.side}`)} {shown(displayAmount(p.size))}
                  </span>
                </Button>
              </li>
            ))}
            {partly.map(({ symbol, covers, of }) => (
              <li key={symbol}>
                <Button
                  tone="bare"
                  aria-label={`${t('Go to position', { symbol })}: ${c('Partly covered on', { covers, of, symbol })}`}
                  onClick={() => askForPosition(symbol)}
                >
                  <span>{symbol}</span>
                  <span data-part="">
                    {pos('Stop part')} {pos('Stop part share', { covers, of })}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
