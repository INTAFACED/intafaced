import { useMemo, type ReactNode } from 'react';
import { useHeldBy, useTimeOf } from '../../../../shared/held';
import { Opens, Skel } from '@intafaced/ui/app';
import { moneyCopy } from '../copy';
import { refusalCopy, num } from '../deps';
import { useValueOverTime } from '../pnl-source';
import { offsetMinutes, rangeFromQuery, rangeKey, resolveRange } from '../pnl-time-model';
import { Amount, Card, ErrorNote, TableBox, dayText } from './parts';
import type { TradingBridge } from '../pnl-result';
import { dec, decOrNull } from '../../../../data/decimal';
import { INTERVAL_COPY, RangePicker, TimeLine } from './time-line';
import { stamp } from '../../../../shared/time';
import {
  BANK_VALUE_HISTORY_TOO_LARGE,
  BANK_VALUE_HISTORY_UNAVAILABLE,
  BANK_VALUE_RANGE_INVALID,
  BANK_VALUE_RANGE_TOO_LONG,
  BRIDGE_LEGS,
  VALUE_PRICES_DOWN,
  bridgeValue,
  signedLine,
  valueLine,
  valueMissingOf,
  type BankValueOverTime,
  type BridgeLeg,
} from '../value-time-model';
import { usePreferences } from '../../../../shared/preferences';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

export const VALUE_REFUSAL: Record<
  string,
  'Pnl range refused' | 'Pnl range too long' | 'Pnl prices unavailable' | 'Value history too large' | 'Value history unavailable'
> = {
  [BANK_VALUE_RANGE_INVALID]: 'Pnl range refused',
  [BANK_VALUE_RANGE_TOO_LONG]: 'Pnl range too long',
  [VALUE_PRICES_DOWN]: 'Pnl prices unavailable',
  [BANK_VALUE_HISTORY_TOO_LARGE]: 'Value history too large',
  [BANK_VALUE_HISTORY_UNAVAILABLE]: 'Value history unavailable',
};

const LEG_COPY: Record<
  BridgeLeg,
  'Bridge opening' | 'Bridge deposits' | 'Bridge withdrawals' | 'Bridge fees' | 'Bridge other' | 'Bridge market' | 'Bridge closing'
> = {
  opening: 'Bridge opening',
  deposits: 'Bridge deposits',
  withdrawals: 'Bridge withdrawals',
  fees: 'Bridge fees',
  otherFlows: 'Bridge other',
  marketMove: 'Bridge market',
  closing: 'Bridge closing',
};

function ValueRows({ data, hidden, copy }: { data: BankValueOverTime; hidden: boolean; copy: Copy }) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  return (
    <details className="app-pnl-points">
      <summary>{t('Value points table')}</summary>
      <TableBox>
        <table data-testid="money-table" className="app-table" aria-label={t('Value points table')}>
          <thead>
            <tr>
              <th scope="col">{t('Pnl point time')}</th>
              <th scope="col" data-align="end">
                {t('Value point total')}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.points.map((point) => (
              <tr key={point.at} data-value-point={point.at} data-usd={point.valueUsd ?? 'missing'}>
                <th scope="row">{stamp(point.at, timeZone)}</th>
                <td data-label={t('Value point total')} data-align="end">
                  {point.valueUsd === null ? t('Pnl point missing') : <Amount value={num.money(point.valueUsd)} hidden={hidden} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </details>
  );
}

function ValueMissing({ data, copy }: { data: BankValueOverTime; copy: Copy }) {
  const { t } = copy;
  const missing = valueMissingOf(data.points);
  if (missing.count === 0) return null;
  return (
    <div data-testid="money-note" data-label="value-missing" data-count={missing.count}>
      <p className="app-pline">{t('Pnl missing points', { count: String(missing.count) })}</p>
      <ul className="app-pnl-list">
        {missing.coins.map((assetId) => (
          <li key={assetId} data-asset={assetId} data-reason="no_price">
            {t('Missing no price', { asset: assetId })}
          </li>
        ))}
      </ul>
    </div>
  );
}

type ValueRead =
  | { status: 'ready'; data: BankValueOverTime }
  | { status: 'verify'; words: ReturnType<typeof refusalCopy> }
  | { status: 'other'; note: ReactNode; loading?: true };

export interface ValueTime {
  readonly read: ValueRead;
  readonly offset: number;
  readonly points: ReturnType<typeof valueLine>;
}

export function useValueTime(search: string, first: string | null): ValueTime {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const offset = useMemo(() => offsetMinutes(timeZone, Date.now()), [timeZone]);
  const parsed = rangeFromQuery(search);
  const askKey = rangeKey(parsed);
  const ask = useHeldBy(parsed, askKey);
  const now = useTimeOf(ask);
  const range = useMemo(() => resolveRange(ask, now, offset, first), [ask, now, offset, first]);
  const result = useValueOverTime(range);
  const points = useMemo(() => (result.status === 'ready' ? valueLine(result.data.points) : []), [result]);

  let read: ValueRead;
  if (ask.kind === 'invalid') {
    read = {
      status: 'other',
      note: (
        <p data-testid="money-note" className="app-pline">
          {t('Range invalid')}
        </p>
      ),
    };
  } else if (range === null || result.status === 'empty') {
    read = {
      status: 'other',
      note: (
        <p data-testid="money-note" className="app-pline">
          {t('Value all needs a start')}
        </p>
      ),
    };
  } else if (result.status === 'loading') {
    read = { status: 'other', loading: true, note: <Skel rows={2} label={t('Value over time')} /> };
  } else if (result.status === 'error') {
    read = {
      status: 'other',
      note: <ErrorNote title={t('Value over time unreadable')} onRetry={result.retry} retryLabel={t('Try again')} />,
    };
  } else if (result.status === 'refused') {
    const own = VALUE_REFUSAL[result.code];
    const words = refusalCopy(result.code);
    read =
      !own && words.action
        ? { status: 'verify', words }
        : {
            status: 'other',
            note: (
              <p data-testid="money-note" className="app-pline" data-refused={result.code}>
                {own ? t(own) : `${words.title}. ${words.body ?? ''}`} {words.reference ?? ''}
              </p>
            ),
          };
  } else {
    read = { status: 'ready', data: result.data };
  }
  return { read, offset, points };
}

export function ValueOverTimeCard({ value, search, hidden }: { value: ValueTime; search: string; hidden: boolean }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const { read, offset, points } = value;
  if (read.status === 'verify') return null;
  return (
    <Card label={t('Value over time')}>
      <RangePicker search={search} offset={offset} copy={copy} />
      {read.status === 'ready' ? (
        <>
          <TimeLine
            points={points}
            from={read.data.from}
            to={read.data.to}
            label={t('Value chart label', { from: stamp(read.data.from, timeZone), to: stamp(read.data.to, timeZone) })}
            chart="value-over-time"
            signed={false}
            hidden={hidden}
            copy={copy}
          />
          <ValueMissing data={read.data} copy={copy} />
          <p data-testid="money-note" className="app-pline" data-value-interval={read.data.interval}>
            {t(INTERVAL_COPY[read.data.interval])}
          </p>
          <ValueRows data={read.data} hidden={hidden} copy={copy} />
        </>
      ) : (
        read.note
      )}
      <p data-testid="money-note" className="app-pline">
        {t('Value over time rule')}
      </p>
    </Card>
  );
}

const PANEL_LEGS = ['opening', 'deposits', 'withdrawals', 'otherFlows', 'marketMove', 'closing'] as const;

function netOther(bridge: BankValueOverTime['bridge']): string | null {
  const other = dec(bridge.otherFlowsUsd);
  const fees = dec(bridge.feesUsd);
  return other === null || fees === null ? null : decOrNull(other - fees);
}

const isZero = (value: string | null) => dec(value) === 0n;

export function valueHasMoney({ read }: ValueTime): boolean {
  return read.status === 'ready' && !BRIDGE_LEGS.every(({ leg }) => isZero(bridgeValue(read.data.bridge, leg)));
}

interface WorthLine {
  leg: string;
  label: string;
  usd: string | null;
  text: string | null;
}

function WorthLines({ lines, hidden, copy }: { lines: readonly WorthLine[]; hidden: boolean; copy: Copy }) {
  return (
    <table data-testid="money-table" className="app-pnl-lines" data-bridge="value">
      <tbody>
        {lines.map((line) => (
          <tr
            key={line.leg}
            data-leg={line.leg}
            data-usd={line.usd ?? 'unknown'}
            className={line.leg === 'closing' ? 'app-pnl-lines__tot' : undefined}
          >
            <th scope="row">{line.label}</th>
            <td className="app-num">{line.text === null ? copy.t('Unknown') : <Amount value={line.text} hidden={hidden} />}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ChangeInValueCard({
  value,
  trading,
  span,
  onDetails,
  hidden,
}: {
  value: ValueTime;
  trading: TradingBridge | null;
  span: string;
  onDetails: () => void;
  hidden: boolean;
}) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const { read } = value;
  if (read.status === 'verify') return null;
  const signed = (usd: string | null, sign: 1 | -1) => {
    const shown = signedLine(usd, sign);
    return shown === null ? null : num.moneyChange(shown);
  };
  const otherWords = (usd: string | null) =>
    t(usd === null || isZero(usd) ? 'Other money' : usd.startsWith('-') ? 'Other money out' : 'Other money in');
  const plain = (usd: string | null) => (usd === null ? null : num.money(usd));
  const bridge = read.status === 'ready' ? read.data.bridge : null;
  const bankEmpty = bridge !== null && BRIDGE_LEGS.every(({ leg }) => isZero(bridgeValue(bridge, leg)));
  let lines: WorthLine[] | null = null;
  if (trading !== null && (bankEmpty || (read.status === 'other' && !read.loading))) {
    const { opening, deposits, withdrawals, other, trades, closing, from } = trading;
    lines = [
      { leg: 'opening', label: t('Worth on', { day: dayText(from, timeZone) }), usd: opening, text: plain(opening) },
      ...(deposits !== null && withdrawals !== null
        ? [
            { leg: 'deposits', label: t('Bridge deposits'), usd: deposits, text: signed(deposits, 1) },
            { leg: 'withdrawals', label: t('Bridge withdrawals'), usd: withdrawals, text: signed(withdrawals, -1) },
            ...(isZero(other) ? [] : [{ leg: 'otherFlows', label: otherWords(other), usd: other, text: signed(other, 1) }]),
          ]
        : [{ leg: 'otherFlows', label: t('Deposits less withdrawals'), usd: other, text: signed(other, 1) }]),
      { leg: 'trades', label: t('Your trades'), usd: trades, text: signed(trades, 1) },
      { leg: 'closing', label: t('Worth now'), usd: closing, text: plain(closing) },
    ];
  } else if (bridge !== null && read.status === 'ready') {
    const other = netOther(bridge);
    const words = {
      opening: t('Worth on', { day: dayText(read.data.from, timeZone) }),
      deposits: t('Bridge deposits'),
      withdrawals: t('Bridge withdrawals'),
      otherFlows: otherWords(other),
      marketMove: t('Trades and prices'),
      closing: t('Worth now'),
    };
    lines = PANEL_LEGS.map((leg) => {
      const usd = leg === 'otherFlows' ? other : bridgeValue(bridge, leg);
      const ends = leg === 'opening' || leg === 'closing';
      return { leg, label: words[leg], usd, text: ends ? plain(usd) : signed(usd, leg === 'withdrawals' ? -1 : 1) };
    });
  }
  return (
    <Card
      label={t('Bridge')}
      action={
        <Opens sheet="value" look="quiet" onPress={onDetails}>
          {span}
        </Opens>
      }
    >
      {lines !== null ? <WorthLines lines={lines} hidden={hidden} copy={copy} /> : read.status === 'ready' ? null : read.note}
    </Card>
  );
}

export function FullBridgeCard({ value, hidden }: { value: ValueTime; hidden: boolean }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const { read } = value;
  if (read.status !== 'ready') return null;
  const { data } = read;
  const { bridge } = data;
  return (
    <Card
      label={t('How it adds up')}
      action={
        <span className="app-label app-t3">{t('Bridge range', { from: stamp(data.from, timeZone), to: stamp(data.to, timeZone) })}</span>
      }
    >
      <table data-testid="money-table" className="app-pnl-lines" data-bridge="full">
        <tbody>
          {BRIDGE_LEGS.map(({ leg, sign }) => {
            const legValue = bridgeValue(bridge, leg);
            const shown = signedLine(legValue, sign);
            return (
              <tr
                key={leg}
                data-leg={leg}
                data-usd={legValue ?? 'unknown'}
                className={leg === 'closing' ? 'app-pnl-lines__tot' : undefined}
              >
                <th scope="row">{t(LEG_COPY[leg])}</th>
                <td className="app-num">
                  {shown === null ? (
                    t('Not known')
                  ) : (
                    <Amount value={sign !== 0 && leg !== 'opening' ? num.moneyChange(shown) : num.money(shown)} hidden={hidden} />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {bridge.missing.length > 0 ? (
        <p data-testid="money-note" className="app-pline" data-label="bridge-missing">
          {t('Bridge unknown', { assets: bridge.missing.map((item) => item.assetId).join(', ') })}
        </p>
      ) : null}
      <p data-testid="money-note" className="app-pline">
        {t('Bridge rule')}
      </p>
    </Card>
  );
}
