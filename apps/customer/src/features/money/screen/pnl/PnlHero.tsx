import { useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ChipGroup, IconKey, Opens, Tag } from '@intafaced/ui/app';
import { savePreferences, usePreferences } from '../../../../shared/preferences';
import { moneyCopy } from '../copy';
import { num } from '../deps';
import { splitNumber } from '../../../../data/figures';
import type { LinePoint } from '../pnl-time-model';
import { MASK, changeWord, dayText, trendOf } from './parts';
import { nearest, step } from './time-line';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const W = 1000;
const H = 100;
const PAD = 4;

function ResultChart({
  points,
  label,
  hidden,
  onAt,
  copy,
}: {
  points: readonly LinePoint[];
  label: string;
  hidden: boolean;
  onAt: (point: LinePoint | null) => void;
  copy: Copy;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const [at, setAt] = useState<number | null>(null);
  const drawn = useMemo(() => {
    const known = points.flatMap((p) => (p.usd === null ? [] : [parseFloat(p.usd)]));
    const t0 = Date.parse(points[0]?.at ?? '');
    const span = Date.parse(points.at(-1)?.at ?? '') - t0;
    const lo = Math.min(0, ...known);
    const hi = Math.max(0, ...known);
    const y = (v: number) => Math.round((PAD + (1 - (v - lo) / (hi - lo || 1)) * (H - PAD * 2)) * 100) / 100;
    const places = points.map((p) => ({
      x: span > 0 ? Math.round(((Date.parse(p.at) - t0) / span) * W) : 0,
      y: p.usd === null ? null : y(parseFloat(p.usd)),
    }));
    let pen = false;
    const path = places
      .map((p) => {
        if (p.y === null) {
          pen = false;
          return '';
        }
        const move = pen ? 'L' : 'M';
        pen = true;
        return `${move}${p.x} ${p.y}`;
      })
      .join('');
    return { places, path, zero: y(0), last: known.at(-1) ?? 0 };
  }, [points]);
  const choose = (next: number | null) => {
    setAt(next);
    onAt(next === null ? null : (points[next] ?? null));
  };
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width > 0 && !hidden) choose(nearest(points, (event.clientX - box.left) / box.width));
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = step(event.key, at, points.length);
    if (next === undefined || hidden) return;
    event.preventDefault();
    choose(next);
  };
  const trend = drawn.last > 0 ? ' app-pnlchart--gain' : drawn.last < 0 ? '' : ' app-pnlchart--flat';
  const focus = at === null ? null : (points[at] ?? null);
  const place = at === null ? null : (drawn.places[at] ?? null);
  const end = drawn.places.at(-1);
  return (
    <div
      className={`app-pnlchart${trend}${focus ? ' app-pnlchart--scrubbing' : ''}`}
      role="group"
      aria-label={t('Pnl chart keys')}
      tabIndex={0}
      onKeyDown={key}
      onBlur={() => choose(null)}
      onPointerMove={pick}
      onPointerLeave={() => choose(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={label} data-chart="result">
        {[0.25, 0.5, 0.75].map((share) => (
          <line key={share} className="app-pnlchart__grid" x1="0" x2={W} y1={H * share} y2={H * share} />
        ))}
        <line className="app-pnlchart__zero" x1="0" x2={W} y1={drawn.zero} y2={drawn.zero} />
        <path className="app-pnlchart__line" d={drawn.path} />
        {place ? <line className="app-pnlchart__x" x1={place.x} x2={place.x} y1="0" y2={H} /> : null}
        {end && end.y !== null ? <line className="app-pnlchart__end" x1={end.x} x2={end.x} y1={end.y} y2={end.y} /> : null}
        {place && place.y !== null ? <line className="app-pnlchart__at" x1={place.x} x2={place.x} y1={place.y} y2={place.y} /> : null}
      </svg>
      <p
        className="app-pnlchart__pill"
        role="status"
        data-at={focus?.at}
        style={{ insetInlineStart: `${Math.max(12, Math.min(88, (place?.x ?? 0) / (W / 100)))}%` }}
      >
        {focus ? (
          <>
            <span className="app-num">{focus.usd === null ? t('Unknown') : num.moneyChange(focus.usd)}</span>{' '}
            <span className="app-t3">{dayText(focus.at, timeZone)}</span>
          </>
        ) : null}
      </p>
    </div>
  );
}

export type HeroState =
  | { kind: 'loading' }
  | { kind: 'ready'; usd: string | null; share: string | null; points: readonly LinePoint[] }
  | { kind: 'words'; words: ReactNode };

export function PnlHero<Range extends string>({
  label,
  when,
  state,
  ranges,
  range,
  onRange,
  realised,
  unrealised,
  fees,
  onDetails,
  copy,
}: {
  label: string;
  when: string;
  state: HeroState;
  ranges: readonly { id: Range; label: string }[];
  range: Range | null;
  onRange: (range: Range) => void;
  realised: string | null;
  unrealised: string | null;
  fees: string | null;
  onDetails: () => void;
  copy: Copy;
}) {
  const { t } = copy;
  const { hideBalances: hidden } = usePreferences();
  const [at, setAt] = useState<LinePoint | null>(null);
  const shown = state.kind === 'ready' ? (at !== null ? at.usd : state.usd) : null;
  const { whole, cents } = splitNumber(num.moneyChange(shown));
  const figure = (value: string | null, text: string | null, name: string, title: string, signed = true) => (
    <div>
      <dt data-testid="money-label">{title}</dt>
      <dd data-testid="money-total" className={`app-num${signed ? trendOf(value) : ''}`} data-figure={name}>
        {text === null ? <span className="app-t2">{t('Unknown')}</span> : hidden ? MASK : <bdi dir="ltr">{text}</bdi>}
      </dd>
    </div>
  );
  return (
    <section data-testid="money-card" className="app-c8 app-panel app-heropanel app-pnlhero" aria-label={t('Result view')}>
      <div className="app-balance">
        <div data-testid="money-card__head" className="app-balance__label">
          <Opens sheet="detail" onPress={onDetails}>
            {label}
          </Opens>
          <Tag>{t('Pnl indicator tag')}</Tag>
          <IconKey
            icon="eye"
            label={hidden ? t('Show figures') : t('Hide figures')}
            pressed={hidden}
            onPress={() => savePreferences({ hideBalances: !hidden })}
          />
        </div>
        <p data-testid="money-total" className="app-hero app-num" data-figure="result" data-usd={shown ?? 'unknown'}>
          {state.kind === 'loading' ? (
            <span className="app-hero__cents" aria-busy="true">
              …
            </span>
          ) : shown === null ? (
            <span className="app-hero__cents">{t('Unknown')}</span>
          ) : hidden ? (
            <span aria-label={t('Hidden figure')}>{MASK}</span>
          ) : (
            <bdi dir="ltr">
              {whole}
              <span className="app-hero__cents">{cents}</span>
            </bdi>
          )}
        </p>
        <p className="app-balance__change">
          {state.kind === 'ready' && state.share !== null ? (
            <>
              <span className={`app-num${trendOf(state.share)}`} data-figure="result-share">
                {hidden ? MASK : changeWord(state.share)}
              </span>
              <span className="app-balance__when">{t('On your money', { when })}</span>
            </>
          ) : (
            <span className="app-balance__when">{when}</span>
          )}
        </p>
      </div>
      {ranges.length > 1 ? <ChipGroup label={t('Pnl range')} options={ranges} chosen={range} onChoose={onRange} /> : null}
      <dl className="app-figs" style={{ '--app-n': 3 } as CSSProperties}>
        {figure(realised, realised === null ? null : num.moneyChange(realised), 'realised', t('Realised'))}
        {figure(unrealised, unrealised === null ? null : num.moneyChange(unrealised), 'unrealised', t('Unrealised'))}
        {figure(fees, fees === null ? null : num.cents(fees), 'fees-paid', t('Fees paid USDC'), false)}
      </dl>
      {state.kind === 'ready' && state.points.length > 1 && state.usd !== null ? (
        <ResultChart
          points={state.points}
          label={t('Pnl chart label', { from: dayOfPoint(state.points[0]), to: dayOfPoint(state.points.at(-1)) })}
          hidden={hidden}
          onAt={setAt}
          copy={copy}
        />
      ) : (
        <div className="app-pnlhero__words">{state.kind === 'words' ? state.words : null}</div>
      )}
    </section>
  );
}

const dayOfPoint = (point: LinePoint | undefined) => (point ? dayText(point.at, 'device') : '');
