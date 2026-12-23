import { coinName } from '@intafaced/contracts/coin-name';
import { useCommandValue } from '../../../shared/command-values';
import type { ReactNode } from 'react';
import { Tag, heldStateOf, totalFreshness, useFreshnessClock, type HeldState } from '@intafaced/ui/app';
import type { UiDisplayCurrency } from '@intafaced/contracts/ui-view-preferences';
import { useAsOfText } from '../../trade';
import { levelName, uiCopy } from '../../../shared/ui-copy';
import { STANDING_STALE_AFTER_MS, type PartId, type Standing, type ValuedPart } from './standing';
import { refusalCopy } from './deps';
import { whereCopy } from './where-it-sits-copy';
import { standingCopy } from './standing-copy';
import { HeroNumber } from '../../../shared/hero-number';
import { num } from '../../../data';
import { HeroTotal, Shown, btcParts, usdParts } from './money-parts';

type T = ReturnType<typeof standingCopy.useCopy>['t'];

const PART_LABEL = { wallet: 'Part wallet', venue: 'Part venue', partner: 'Part partner', moving: 'Part moving' } as const satisfies Record<
  PartId,
  string
>;
const unknownOf = (part: ValuedPart): string[] => [...new Set([...part.missing, ...part.elsewhere].map(coinName))];
function partName(part: ValuedPart, t: T): string {
  return part.id === 'partner' && !part.label ? t('Part partner unnamed') : t(PART_LABEL[part.id], { name: part.label });
}

function heldLabels(t: T): Partial<Record<HeldState, string>> {
  return { stale: t('Held stale'), unknown: t('Held unknown'), transit: t('Held transit') };
}

function Held({
  state,
  asOf,
  asOfText,
  t,
  timeTestId,
}: {
  state: HeldState;
  asOf?: string | null;
  asOfText?: string;
  t: T;
  timeTestId?: string;
}) {
  const word = heldLabels(t)[state];
  const time = state !== 'unknown' && asOf ? asOf : null;
  return (
    <span data-slot="held-mark" data-held={state}>
      {word ? (
        <Tag>
          <span data-part="word">{word}</span>
        </Tag>
      ) : null}
      {time ? (
        <>
          {word ? ' · ' : null}
          <time dateTime={time} data-testid={timeTestId}>
            {asOfText ?? time}
          </time>
        </>
      ) : null}
    </span>
  );
}

const PART_SOURCE = {
  wallet: 'Source wallet',
  venue: 'Source venue',
  partner: 'Source partner',
  moving: 'Source moving',
} as const satisfies Record<PartId, string>;

export interface DrawnFace {
  readonly head: (test: boolean) => ReactNode;
  readonly figure: (total: { value: string; unit: 'usd' | 'btc' }) => ReactNode;
  readonly sheet: (lines: ReactNode) => ReactNode;
}

export function StandingTotal({
  standing,
  pricesFailed,
  displayCurrency,
  hidden,
  testId,
  face = 'full',
  renderHeadline,
  renderDesk,
  foldLead,
  foldMore,
  change,
  lineStart,
  lineEnd,
  drawn,
  holdsNothing = false,
}: {
  standing: Standing;
  pricesFailed: boolean;
  displayCurrency: UiDisplayCurrency;
  hidden: boolean;
  testId: string;
  face?: 'full' | 'open' | 'headline' | 'desk';
  renderHeadline?: (balance: ReactNode, details: ReactNode) => ReactNode;
  renderDesk?: (face: { figure: ReactNode; lines: ReactNode; partsLine: ReactNode }) => ReactNode;
  foldLead?: ReactNode;
  foldMore?: ReactNode;
  change?: ReactNode;
  lineStart?: ReactNode;
  lineEnd?: ReactNode;
  drawn?: DrawnFace;
  holdsNothing?: boolean;
}) {
  const { t } = standingCopy.useCopy();
  const where = whereCopy.useCopy();
  const asOfText = useAsOfText();
  const { totalUsd, btc, prices } = standing;
  const unanswered = standing.parts.filter((part) => part.state === 'unread' && !part.unopened);
  useCommandValue('portfolio', (drawn || face === 'headline' || face === 'desk') && !hidden && !standing.reading ? totalUsd : null);
  const btcTotal = btc !== null && btc.total !== null ? btc.total : null;
  const test = Boolean(prices?.test) || standing.parts.some((part) => part.test);
  const figure = (
    <div
      className={face === 'full' ? undefined : 'app-hero'}
      data-testid="standing-figure"
      data-unit={btcTotal !== null ? 'BTC' : 'USD'}
      data-total-usd={hidden ? undefined : (totalUsd ?? '')}
    >
      {standing.reading ? (
        <span aria-busy="true">
          <HeroNumber value={null} unit="usd" hidden={hidden} />
        </span>
      ) : hidden ? (
        <HeroNumber value={null} unit={btcTotal !== null ? 'btc' : 'usd'} hidden />
      ) : totalUsd === null ? (
        <span data-testid="standing-no-total">{t('No total')}</span>
      ) : face !== 'full' ? (
        <HeroNumber value={btcTotal ?? totalUsd} unit={btcTotal !== null ? 'btc' : 'usd'} hidden={hidden} />
      ) : (
        <HeroTotal parts={btcTotal !== null ? btcParts(btcTotal) : usdParts(totalUsd)} hidden={hidden} unknownLabel={t('No total')} />
      )}
    </div>
  );
  const lines = (
    <>
      {hidden || totalUsd === null ? null : <TotalAsOf standing={standing} t={t} asOfText={asOfText} />}
      <p
        data-testid="standing-prices"
        className="lt-hint"
        data-state={standing.reading ? 'reading' : pricesFailed ? 'failed' : prices ? 'published' : 'unpublished'}
      >
        {standing.reading ? (
          t('Part reading')
        ) : !prices && (hidden || totalUsd !== null) ? (
          pricesFailed ? (
            refusalCopy('bank.prices_unavailable').title
          ) : (
            where.t('No price published')
          )
        ) : pricesFailed ? (
          t('Prices failed')
        ) : !prices ? (
          t('No price published')
        ) : (
          <>
            {!hidden && totalUsd === null && standing.unpriced.length > 0 ? `${t('Nothing priced')} ` : null}
            {t('Prices source', { source: prices.source })}{' '}
            <time dateTime={prices.asOf} data-testid="standing-prices-as-of">
              {asOfText(prices.asOf)}
            </time>
          </>
        )}
      </p>
      <UnitNote standing={standing} displayCurrency={displayCurrency} hidden={hidden} t={t} />
      <ul data-testid="standing-parts" className="lt-rows">
        {standing.parts.map((part) => (
          <Part key={part.id} part={part} hidden={hidden} t={t} asOfText={asOfText} />
        ))}
      </ul>
      {!hidden && unanswered.length > 0 ? (
        <p data-testid="standing-unread" role="status" data-parts={unanswered.map((part) => part.id).join(',')}>
          {t('Unread note', {
            parts: unanswered.map((part) => partName(part, t)).join(', '),
          })}
        </p>
      ) : null}
      {standing.parts
        .filter((part) => !hidden && part.missing.length > 0)
        .map((part) => (
          <p key={part.id} data-testid="standing-missing" role="status" data-part={part.id}>
            {t('Missing note', { assets: part.missing.join(', ') })}
          </p>
        ))}
      {standing.parts
        .filter((part) => !hidden && part.elsewhere.length > 0)
        .map((part) => (
          <p key={part.id} data-testid="standing-elsewhere" role="status" data-part={part.id}>
            {t('Elsewhere note', { networks: part.elsewhere.join(', ') })}
          </p>
        ))}
      {!hidden && standing.unpriced.length > 0 && (prices || totalUsd !== null) ? (
        <p data-testid="standing-unpriced" data-assets={standing.unpriced.join(',')}>
          {t('Unpriced note', { assets: standing.unpriced.join(', ') })}
        </p>
      ) : null}
    </>
  );
  if (drawn)
    return (
      <section data-testid={testId} data-standing="" data-face="drawn" className="hm-where" aria-label={t('Title')}>
        {drawn.head(test)}
        <div
          data-testid="standing-figure"
          data-unit={btcTotal !== null ? 'BTC' : 'USD'}
          data-total-usd={hidden ? undefined : (totalUsd ?? '')}
          className={!hidden && totalUsd === null && !holdsNothing ? undefined : 'app-hero'}
        >
          {hidden ? (
            <HeroNumber value={null} unit={btcTotal !== null ? 'btc' : 'usd'} hidden />
          ) : totalUsd === null && holdsNothing ? (
            drawn.figure({ value: '0', unit: 'usd' })
          ) : totalUsd === null && standing.reading ? (
            <span className="app-hero" aria-busy="true">
              <HeroNumber value={null} unit="usd" hidden={hidden} />
            </span>
          ) : totalUsd === null ? (
            <span data-testid="standing-no-total" className="app-head">
              {t('No total')}
            </span>
          ) : (
            drawn.figure(btcTotal !== null ? { value: btcTotal, unit: 'btc' } : { value: totalUsd, unit: 'usd' })
          )}
        </div>
        {change}
        {drawn.sheet(lines)}
      </section>
    );
  if (face === 'desk' && renderDesk)
    return (
      <section data-testid={testId} data-standing="" data-face="desk" className="money-desk__total" aria-label={t('Title')}>
        {renderDesk({ figure, lines, partsLine: <PartsLine standing={standing} hidden={hidden} t={t} /> })}
      </section>
    );
  if (face === 'headline') {
    const balance = (
      <>
        {figure}
        {change}
        <div className="app-balance__change">
          {lineStart}
          {lineEnd}
        </div>
      </>
    );
    const details = (
      <details className="app-moneyfold" data-testid="standing-worked-out">
        <summary>{t('Worked out')}</summary>
        <div>
          {foldLead}
          <PartsLine standing={standing} hidden={hidden} t={t} />
          {lines}
          {foldMore}
        </div>
      </details>
    );
    return (
      <section data-testid={testId} data-standing="" data-face="headline" className="app-statement" aria-label={t('Title')}>
        {renderHeadline ? (
          renderHeadline(balance, details)
        ) : (
          <>
            {balance}
            {details}
          </>
        )}
      </section>
    );
  }
  return (
    <section data-testid={testId} data-standing="" className="lt-stack" aria-label={t('Title')}>
      {figure}
      {lines}
    </section>
  );
}

const LINE_NAME = { wallet: 'Line wallet', venue: 'Line venue', partner: 'Line partner', moving: 'Line moving' } as const satisfies Record<
  PartId,
  string
>;

function PartsLine({ standing, hidden, t, start, end }: { standing: Standing; hidden: boolean; t: T; start?: ReactNode; end?: ReactNode }) {
  if (standing.parts.length === 0) return null;
  return (
    <p className="lt-hint" data-testid="standing-line">
      {start ? <>{start} </> : null}
      {standing.parts.map((part, index) => {
        const name = t(LINE_NAME[part.id]);
        return (
          <span key={part.id} data-line-part={part.id}>
            {index > 0 ? ' · ' : null}
            {hidden ? (
              <>
                {name} <Shown text={null} hidden />
              </>
            ) : part.state === 'reading' ? (
              t('Line reading', { part: name })
            ) : part.state === 'unread' ? (
              t(part.unopened ? 'Line not opened' : 'Line not known', { part: name })
            ) : part.rows.length === 0 ? (
              t(unknownOf(part).length > 0 ? 'Line not known' : 'Line empty', { part: name })
            ) : part.valueUsd === null ? (
              t('Line not valued', { part: name })
            ) : (
              <>
                {name} <Shown text={num.money(part.valueUsd)} hidden={hidden} />
                {unknownOf(part).length > 0 ? ` (${t('Line missing', { assets: unknownOf(part).join(', ') })})` : null}
              </>
            )}
          </span>
        );
      })}
      {end ? <> {end}</> : null}
    </p>
  );
}

function TotalAsOf({ standing, t, asOfText }: { standing: Standing; t: T; asOfText: (iso: string) => string }) {
  const read = standing.parts.filter((part): part is ValuedPart & { asOf: string } => part.state === 'read' && part.asOf !== null);
  const oldest = read.reduce<string | null>(
    (min, part) => (min === null || Date.parse(part.asOf) < Date.parse(min) ? part.asOf : min),
    null,
  );
  const now = useFreshnessClock({ asOf: oldest, staleAfterMs: STANDING_STALE_AFTER_MS, enabled: oldest !== null });
  const total = totalFreshness(
    read.map((part) => ({ state: heldStateOf({ asOf: part.asOf, now, staleAfterMs: STANDING_STALE_AFTER_MS }), asOf: part.asOf })),
  );
  return (
    <p data-testid="standing-as-of" data-held={total.state} className="lt-hint">
      {t('Total as of')}{' '}
      <Held
        state={total.state}
        asOf={total.asOf}
        asOfText={total.asOf ? asOfText(total.asOf) : undefined}
        t={t}
        timeTestId="standing-as-of-time"
      />
    </p>
  );
}

function UnitNote({
  standing,
  displayCurrency,
  hidden,
  t,
}: {
  standing: Standing;
  displayCurrency: UiDisplayCurrency;
  hidden: boolean;
  t: T;
}) {
  const { btc, prices, totalUsd } = standing;
  if (totalUsd === null) return null;
  if (displayCurrency !== 'USD' && displayCurrency !== 'BTC')
    return (
      <p data-testid="standing-unit-note" data-total-unit="USD">
        {t('Other currency', { currency: displayCurrency })}
      </p>
    );
  if (btc === null) return null;
  if (btc.total !== null)
    return (
      <p data-testid="standing-unit-note" data-total-unit="BTC">
        {hidden
          ? t('Shown in BTC hidden', { source: prices?.source ?? '' })
          : t('Shown in BTC', { source: prices?.source ?? '', usd: num.money(totalUsd) })}
      </p>
    );
  return (
    <p data-testid="standing-unit-note" data-total-unit="USD">
      {t('BTC price missing')}
    </p>
  );
}

function Part({ part, hidden, t, asOfText }: { part: ValuedPart; hidden: boolean; t: T; asOfText: (iso: string) => string }) {
  const ui = uiCopy.useCopy().t;
  const read = part.state === 'read';
  const now = useFreshnessClock({ asOf: part.asOf, staleAfterMs: STANDING_STALE_AFTER_MS, enabled: read && part.asOf !== null });
  const held: HeldState | null =
    part.state === 'reading' || part.unopened
      ? null
      : heldStateOf({ asOf: part.asOf, now, staleAfterMs: STANDING_STALE_AFTER_MS, unknown: part.state === 'unread' });
  return (
    <li
      data-testid="standing-part"
      data-part={part.id}
      data-state={hidden ? undefined : part.state}
      data-held={hidden ? undefined : (held ?? undefined)}
      data-value-usd={hidden ? undefined : (part.valueUsd ?? '')}
    >
      <span>
        <span data-testid="standing-part-label">{partName(part, t)}</span>
      </span>
      <span className="lt-hint">
        <span data-testid="standing-part-source">{t(PART_SOURCE[part.id])}</span>
        {part.test && part.label ? (
          <>
            {', '}
            <span data-testid="standing-part-adapter">{t('Source TEST adapter', { name: part.label })}</span>
          </>
        ) : null}
        {!hidden && held !== null && held !== 'unknown' && part.asOf ? (
          <>
            {' · '}
            <Held state={held} asOf={part.asOf} asOfText={asOfText(part.asOf)} t={t} timeTestId="standing-part-as-of" />
          </>
        ) : null}
      </span>
      {hidden ? (
        <Shown testId="standing-part-value" text={null} hidden />
      ) : part.state === 'reading' ? (
        <span className="lt-hint">{t('Part reading')}</span>
      ) : part.unopened ? (
        <span className="lt-hint" data-testid="standing-part-unopened">
          {part.needs ? t('Part needs level', { level: levelName(ui, part.needs) }) : t('Part not opened')}
        </span>
      ) : part.state === 'unread' ? (
        <span>
          <Held state="unknown" t={t} /> <span data-testid="standing-part-unread">{t('Part unread')}</span>
        </span>
      ) : part.rows.length === 0 ? (
        <span className="lt-hint">
          {unknownOf(part).length > 0 ? t('Line missing', { assets: unknownOf(part).join(', ') }) : t('Part empty')}
        </span>
      ) : part.valueUsd === null ? (
        <span>
          <Shown
            testId="standing-part-amounts"
            slot="amount"
            text={part.rows.map((row) => `${num.coin(row.amount)} ${coinName(row.asset)}`).join(', ')}
            hidden={hidden}
          />{' '}
          <span className="lt-hint">{t('Part not valued')}</span>
        </span>
      ) : (
        <Shown testId="standing-part-value" text={num.money(part.valueUsd)} hidden={hidden} />
      )}
    </li>
  );
}
