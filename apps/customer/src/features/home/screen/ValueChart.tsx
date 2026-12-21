import type { BankValueBridge } from '@intafaced/contracts/bank-value-history';
import { useMemo, useState } from 'react';
import { HistoryChart, historySteps } from '../../../shared/HistoryChart';
import { Chart, ChipGroup, Fail, Note, useAppProduct } from '@intafaced/ui/app';
import { classifyRefusal } from '../../../data/refusal-codes';
import { useValueOverTime } from '../../money';
import { READ_OF, cutRange, useAccountHistoryOf, useVenueApi, type AccountRange } from '../../trade';
import { usePreferences } from '../../../shared/preferences';
import { homeCopy } from './copy';
import { commandCopy } from './command-copy';
import { axisTime, dayTime } from './clock';
import { dec, num, str } from './deps';
import { Shown } from './app-parts';
import { useHomeOwner, useHomeStanding } from './HomeStanding';

const RANGES = [
  { key: '1D', hours: 24 },
  { key: '1W', hours: 24 * 7 },
  { key: '1M', hours: 24 * 30 },
  { key: '3M', hours: 24 * 90 },
  { key: 'All', hours: 24 * 365 * 5 },
] as const;
type RangeKey = (typeof RANGES)[number]['key'];

const ACCOUNT_RANGE: Record<RangeKey, AccountRange> = { '1D': '1D', '1W': '1W', '1M': '1M', '3M': '3M', All: 'ALL' };

type Point = { at: string; value: string | null };
type AccountHistorySeries = { known: true; value: readonly Point[] } | { known: false } | undefined;
export type HomeValue = {
  state: 'reading' | 'down' | 'connect' | 'empty' | 'drawn';
  own: boolean;
  interval?: number;
  rangeChange?: string;
  gainBaseline?: string;
  threeMonths: boolean;
  points: readonly Point[];
};

function rangeChange(points: readonly Point[], bridge?: BankValueBridge) {
  if (!bridge || bridge.flowFree === false || bridge.missing.length || points.length < 2 || points.some((p) => p.value === null))
    return undefined;
  if ([bridge.depositsUsd, bridge.withdrawalsUsd, bridge.otherFlowsUsd].some((amount) => dec(amount) !== 0n)) return undefined;
  const opening = dec(bridge.openingUsd);
  const closing = dec(bridge.closingUsd);
  const move = dec(bridge.marketMoveUsd);
  const fees = dec(bridge.feesUsd);
  if (opening === null || closing === null || move === null || fees === null || fees < 0n) return undefined;
  if (opening !== dec(points[0]?.value) || closing !== dec(points.at(-1)?.value)) return undefined;
  if (closing - opening !== move - fees || closing === opening) return undefined;
  return str(closing - opening);
}

function funded(points: readonly Point[]): readonly Point[] {
  return points.some((p) => p.value === null || (dec(p.value) ?? 0n) !== 0n) ? points : [];
}

const fromOf = (hours: number) => new Date(Math.floor((Date.now() - hours * 3_600_000) / 60_000) * 60_000).toISOString();

function homeValueOf(input: {
  range: RangeKey;
  bank:
    | { status: 'loading' }
    | {
        status: 'ready';
        data: {
          bridge?: BankValueBridge;
          interval?: keyof typeof historySteps;
          points: readonly { at: string; valueUsd: string | null }[];
        };
      }
    | { status: 'error' }
    | { status: 'refused'; code?: string | null }
    | { status: 'empty' };
  owner: string | null;
  history: { data?: { value: { accountValue: AccountHistorySeries } } | null; failure?: unknown };
  whole: AccountHistorySeries;
  now: Date;
}): HomeValue {
  const { range, bank, owner, history, whole, now } = input;
  const banked = bank.status === 'ready' ? funded(bank.data.points.map((p) => ({ at: p.at, value: p.valueUsd }))) : [];
  const fromBank = bank.status === 'loading' || banked.length > 0;
  if (fromBank) {
    const bridge = bank.status === 'ready' ? bank.data.bridge : undefined;
    const change = rangeChange(banked, bridge);
    const interval = bank.status === 'ready' && bank.data.interval ? historySteps[bank.data.interval] : undefined;
    const continuous =
      interval &&
      banked.every((p, i) => {
        if (!i) return true;
        const step = Date.parse(p.at) - Date.parse(banked[i - 1]!.at);
        return step > 0 && step <= interval;
      });
    return {
      state: bank.status === 'loading' ? 'reading' : 'drawn',
      own: false,
      threeMonths: true,
      points: banked,
      rangeChange: change,
      gainBaseline: continuous && bridge?.flowFree && change && !change.startsWith('-') ? (bridge.openingUsd ?? undefined) : undefined,
      interval,
    };
  }
  if (owner === null) {
    const down = bank.status === 'error' || bank.status === 'refused';
    const verify = bank.status === 'refused' && classifyRefusal(bank.code) === 'verify';
    return { state: verify ? 'connect' : down ? 'down' : 'empty', own: false, threeMonths: true, points: [] };
  }
  const threeMonths = Boolean(whole?.known && cutRange(whole.value, '3M', now));
  const read = history.data?.value.accountValue;
  if (!read) return { state: history.failure ? 'down' : 'reading', own: true, threeMonths, points: [] };
  if (!read.known) return { state: 'down', own: true, threeMonths, points: [] };
  const points = funded(cutRange(read.value, ACCOUNT_RANGE[range], now) ?? []);
  return { state: points.length > 0 ? 'drawn' : 'empty', own: true, threeMonths, points };
}

function useHomeValue(range: RangeKey): HomeValue {
  const hours = RANGES.find((r) => r.key === range)!.hours;
  const from = useMemo(() => fromOf(hours), [hours]);
  const bank = useValueOverTime({ from });
  const banked = bank.status === 'ready' ? funded(bank.data.points.map((p) => ({ at: p.at, value: p.valueUsd }))) : [];
  const fromBank = bank.status === 'loading' || banked.length > 0;
  const owner = useHomeOwner();
  const account = fromBank ? null : owner;
  const venue = useVenueApi();
  const history = useAccountHistoryOf(venue, account, READ_OF[ACCOUNT_RANGE[range]]);
  const whole = useAccountHistoryOf(venue, account, 'all').data?.value.accountValue;
  return homeValueOf({ range, bank, owner: account, history, whole, now: new Date() });
}

export function ValueRanges({ range, onRange }: { range: RangeKey; onRange: (range: RangeKey) => void }) {
  const { t } = commandCopy.useCopy();
  const { state, threeMonths } = useHomeValue(range);
  if (state === 'connect') return null;
  return (
    <ChipGroup
      label={t('Value range')}
      options={RANGES.filter((r) => threeMonths || r.key !== '3M').map((r) => ({ id: r.key, label: t(r.key) }))}
      chosen={range}
      onChoose={onRange}
    />
  );
}

export function useValueRange() {
  const desktop = useAppProduct() === 'desktop';
  const phone = useState<RangeKey>('1D');
  const [range, setRange] = useState<RangeKey>(() => {
    const saved: unknown = typeof history === 'undefined' ? null : history.state?.portfolioRange;
    return RANGES.find(({ key }) => key === saved)?.key ?? '1M';
  });
  if (!desktop) return phone;
  return [
    range,
    (next: RangeKey) => {
      setRange(next);
      try {
        history.replaceState({ ...history.state, portfolioRange: next }, '');
      } catch {
        return;
      }
    },
  ] as const;
}

function ValueChartView({ range, hidden, value }: { range: RangeKey; hidden: boolean; value: HomeValue }) {
  const { t } = commandCopy.useCopy();
  const { timeZone } = usePreferences();
  const { state, own, points } = value;
  const label = t(own ? 'Trading account over time, {range}' : 'Your value over time, {range}', { range: t(range) });
  if (hidden)
    return (
      <div className="app-first-reading">
        <Shown value={null} hidden />
      </div>
    );
  if (state === 'reading')
    return (
      <div aria-busy="true" data-testid="home-value-loading">
        <Chart data={{ kind: 'series', points: [] }} label={label} />
      </div>
    );
  if (state === 'down' || (state === 'drawn' && !points.some((p) => p.value !== null)))
    return (
      <div data-testid="home-value-down">
        <Fail name={t('Value chart down')} />
      </div>
    );
  if (state !== 'drawn')
    return (
      <div data-testid="home-value-empty">
        <Note name={t(state === 'connect' ? 'Value chart connect' : 'Value chart empty')} />
      </div>
    );
  const only = points.length === 1 ? points[0] : undefined;
  return (
    <div data-testid="home-value-chart" data-of={own ? 'trading-account' : 'total'}>
      {own ? <p className="hm-chartof app-label app-t3">{t('Trading account value')}</p> : null}
      {only ? (
        <div className="app-chart app-first-reading">
          <span className="app-label app-t2">
            {t('First reading')} · {dayTime(only.at, timeZone)}
          </span>
          <strong className="app-num">{num.moneyExact(only.value)}</strong>
        </div>
      ) : (
        <HistoryChart
          kind="balance"
          rangeChange={value.rangeChange}
          baseline={value.gainBaseline ?? null}
          interval={value.interval}
          points={points.map((p) => ({
            value: p.value,
            at: dayTime(p.at, timeZone) ?? '',
            time: Date.parse(p.at),
            tick: axisTime(p.at, timeZone, range === '1D'),
          }))}
          key={range}
          inspect={num.moneyExact}
          label={label}
        />
      )}
    </div>
  );
}

export function ValueChart({ range, hidden }: { range: RangeKey; hidden: boolean }) {
  const standing = useHomeStanding();
  const value = useHomeValue(range);
  const { t } = homeCopy.useCopy();
  return (
    <>
      {!hidden && value.state === 'drawn' && !value.own && !standing?.reading && standing?.totalUsd == null && (
        <p className="app-label app-t2">{t(standing ? 'Balance history only' : 'Recorded balances')}</p>
      )}
      <ValueChartView range={range} hidden={hidden} value={value} />
    </>
  );
}
