import { useMemo, useState } from 'react';
import { Chart, ChipGroup, Fail, Note } from '@intafaced/ui/app';
import { useValueOverTime } from '../../money';
import { usePreferences } from '../../../shared/preferences';
import { commandCopy } from './command-copy';
import { axisTime, dayTime } from './clock';
import { dec, fmtAmount, str } from './deps';
import { Shown } from './app-parts';

function valueMarks(values: readonly string[]): string[] {
  const read = values.flatMap((value) => dec(value) ?? []);
  if (read.length === 0) return [];
  const hi = read.reduce((a, b) => (b > a ? b : a));
  const lo = read.reduce((a, b) => (b < a ? b : a));
  const places = hi - lo < 10n * 10n ** 18n ? 2 : 0;
  return [hi, (hi + lo) / 2n, lo].map((value) => fmtAmount(str(value), { places, fixed: true }));
}
const TIMES = 6;
const spaced = <T,>(points: readonly T[]): T[] =>
  points.length <= TIMES
    ? [...points]
    : Array.from({ length: TIMES }, (_, i) => points[Math.round((i * (points.length - 1)) / (TIMES - 1))] as T);

const RANGES = [
  { key: '1D', hours: 24 },
  { key: '1W', hours: 24 * 7 },
  { key: '1M', hours: 24 * 30 },
  { key: '3M', hours: 24 * 90 },
  { key: 'All', hours: 24 * 365 * 5 },
] as const;
type RangeKey = (typeof RANGES)[number]['key'];

const fromOf = (hours: number) => new Date(Math.floor((Date.now() - hours * 3_600_000) / 60_000) * 60_000).toISOString();

export function ValueRanges({ range, onRange }: { range: RangeKey; onRange: (range: RangeKey) => void }) {
  const { t } = commandCopy.useCopy();
  return (
    <ChipGroup label={t('Value range')} options={RANGES.map((r) => ({ id: r.key, label: t(r.key) }))} chosen={range} onChoose={onRange} />
  );
}

export function useValueRange() {
  return useState<RangeKey>('1D');
}

export function ValueChart({ range, hidden }: { range: RangeKey; hidden: boolean }) {
  const { t } = commandCopy.useCopy();
  const { timeZone } = usePreferences();
  const hours = RANGES.find((r) => r.key === range)!.hours;
  const from = useMemo(() => fromOf(hours), [hours]);
  const value = useValueOverTime({ from });
  const label = t('Your value over time, {range}', { range: t(range) });
  if (value.status === 'loading')
    return (
      <div aria-busy="true" data-testid="home-value-loading">
        <Chart data={{ kind: 'series', points: [] }} label={label} />
      </div>
    );
  if (value.status === 'error' || value.status === 'refused')
    return (
      <div data-testid="home-value-down">
        <Fail name={t('Value chart down')} />
      </div>
    );
  const all =
    value.status === 'ready' ? value.data.points.flatMap((p) => (p.valueUsd === null ? [] : [{ at: p.at, value: p.valueUsd }])) : [];
  const start = all.findIndex((p) => (dec(p.value) ?? 0n) !== 0n);
  const points = start < 0 ? [] : all.slice(start);
  if (points.length < 2)
    return (
      <div data-testid="home-value-empty">
        <Note name={t('Value chart empty')} />
      </div>
    );
  return (
    <div data-testid="home-value-chart">
      <Chart data={{ kind: 'series', points: points.map((p) => ({ value: p.value, at: dayTime(p.at, timeZone) ?? '' })) }} label={label} />
      <div className="hm-axis app-only-l app-num" aria-hidden="true">
        {valueMarks(points.map((p) => p.value)).map((mark, i) => (
          <span key={i}>
            <Shown value={mark} hidden={hidden} />
          </span>
        ))}
      </div>
      <div className="hm-times app-only-l app-num" aria-hidden="true">
        {spaced(points).map((p) => (
          <span key={p.at}>{axisTime(p.at, timeZone, range === '1D')}</span>
        ))}
      </div>
    </div>
  );
}
