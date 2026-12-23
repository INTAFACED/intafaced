import { useMemo, type ReactNode } from 'react';
import { useHeldBy, useTimeOf } from '../../../../shared/held';
import { Skel } from '@intafaced/ui/app';
import { moneyCopy } from '../copy';
import { refusalCopy, num } from '../deps';
import { useValueOverTime } from '../pnl-source';
import { offsetMinutes, rangeFromQuery, rangeKey, resolveRange } from '../pnl-time-model';
import { partsThatAddUp } from '../cents';
import { Amount, Card, ErrorNote, RefusedNote, TableBox } from './parts';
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
import { useProduct } from '../../../../shared/product';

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

function Rule({ words }: { words: string }) {
  const { t } = moneyCopy.useCopy();
  const note = (
    <p data-testid="money-note" className="app-pline">
      {words}
    </p>
  );
  if (useProduct() !== 'desktop') return note;
  return (
    <details className="app-pnl-points">
      <summary>{t('How it is measured')}</summary>
      {note}
    </details>
  );
}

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
              <tr key={point.at} data-value-point={point.at} data-usd={hidden ? undefined : (point.valueUsd ?? 'missing')}>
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
  | { status: 'other'; note: ReactNode };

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
    read = { status: 'other', note: <Skel rows={2} label={t('Value over time')} /> };
  } else if (result.status === 'error') {
    read = {
      status: 'other',
      note: <ErrorNote title={t('Value over time unreadable')} onRetry={result.retry} retryLabel={t('Try again')} />,
    };
  } else if (result.status === 'refused') {
    const own = VALUE_REFUSAL[result.code];
    const words = refusalCopy(result.code, result);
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

export function ValueOverTimeCard({
  value,
  search,
  picker,
  hidden,
}: {
  value: ValueTime;
  search: string;
  picker: boolean;
  hidden: boolean;
}) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const { read, offset, points } = value;
  if (read.status === 'verify') return null;
  return (
    <Card label={t('Value over time')}>
      {picker ? <RangePicker key={search} search={search} offset={offset} copy={copy} /> : null}
      {read.status === 'ready' ? (
        <>
          <TimeLine
            key={search}
            interval={read.data.interval}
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
          {!hidden && <ValueRows data={read.data} hidden={hidden} copy={copy} />}
        </>
      ) : (
        read.note
      )}
      <Rule words={t('Value over time rule')} />
    </Card>
  );
}

export function ChangeInValueCard({ value, hidden, tie }: { value: ValueTime; hidden: boolean; tie?: ReactNode }) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const { read } = value;
  if (read.status === 'verify') {
    return (
      <Card label={t('Bridge')}>
        <RefusedNote words={read.words} />
      </Card>
    );
  }
  if (read.status !== 'ready') {
    return (
      <Card label={t('Bridge')}>
        {read.note}
        <Rule words={t('Bridge rule')} />
      </Card>
    );
  }
  const { data } = read;
  const { bridge } = data;
  const lines = BRIDGE_LEGS.map(({ leg, sign }) => signedLine(bridgeValue(bridge, leg), sign));
  const closing = BRIDGE_LEGS.findIndex(({ leg }) => leg === 'closing');
  const cents = partsThatAddUp(
    lines[closing] ?? null,
    lines.map((line, i) => (i === closing ? null : line)),
  );
  return (
    <Card
      label={t('Bridge')}
      action={
        <span className="app-label app-t3">{t('Bridge range', { from: stamp(data.from, timeZone), to: stamp(data.to, timeZone) })}</span>
      }
    >
      <table data-testid="money-table" className="app-pnl-lines" data-bridge="value">
        <tbody>
          {BRIDGE_LEGS.map(({ leg, sign }, i) => {
            const legValue = bridgeValue(bridge, leg);
            const shown = cents[i] ?? lines[i] ?? null;
            return (
              <tr
                key={leg}
                data-leg={leg}
                data-usd={hidden ? undefined : (legValue ?? 'unknown')}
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
      {tie}
      <Rule words={t('Bridge rule')} />
    </Card>
  );
}
