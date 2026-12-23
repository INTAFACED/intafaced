import { useMemo, useState, type ReactNode } from 'react';
import { Icon, Pairs, Panel, PanelLink, PaneRow, PLine, Row, Rows, Sheet, Skel, type IconName, type Pair } from '@intafaced/ui/app';
import { MINUS, num, PLUS, UNKNOWN } from '../../../data';
import { add, dec, str, sub, ZERO } from '../../../data/decimal';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import type { ApiClient } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { createTradingSessionApi } from '../embedded-wallet/trading-session';
import { plainDecimal } from '../venue-wallet/venue-account-api';
import { venueApi } from '../../trade';
import { createPqMoneyApi } from './post-quantum-api';
import { postQuantumCopy } from './post-quantum-copy';
import { Unread, when } from './pq-parts';

const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';
const SHOWN = 4;
const SHOWN_WIDE = 6;
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

type Line = {
  key: string;
  at: string;
  icon: IconName;
  name: string;
  sub: string;
  sign: string;
  value: string;
  note?: ReactNode;
  marks: Record<`data-${string}`, string | boolean>;
  valueMarks: Record<`data-${string}`, boolean>;
};

function total(values: readonly (string | null | undefined)[]): bigint | null {
  return values.reduce<bigint | null>((sum, value) => {
    const part = dec(value ?? '0');
    return sum === null || part === null ? null : add(sum, part);
  }, ZERO);
}

function signed(value: bigint | null): string {
  if (value === null) return UNKNOWN;
  const sign = value < ZERO ? MINUS : value > ZERO ? PLUS : '';
  return `${sign}${num.cents(str(value < ZERO ? -value : value))} USDC`;
}

export function PqActivity(props: { api: ApiClient; userId: string; account: ProtocolPqAccount; moved: number; beside?: ReactNode }) {
  const { api, userId, account, moved, beside } = props;
  const { t } = postQuantumCopy.useCopy();
  const owner = account.address.toLowerCase();
  const [all, setAll] = useState(false);
  const money = useMemo(() => createPqMoneyApi(api), [api]);
  const reads = useMemo(() => venueApi(api), [api]);
  const venue = useMemo(() => createTradingSessionApi(api), [api]);
  const door = useResource((signal) => venue.door(signal), `pq-activity-door:${userId}`);
  const ready = door.resource.status === 'ready' && door.resource.data.enabled && door.resource.data.available ? door.resource.data : null;
  const arrivals = useResource(
    (signal) => (ready ? money.arrivals(owner, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-activity-in:${owner}:${ready ? 'on' : 'off'}:${moved}`,
  );
  const departures = useResource(
    (signal) => (ready ? reads.departures(owner, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-activity-out:${owner}:${ready ? 'on' : 'off'}:${moved}`,
  );
  const coins = (figure: string, coin = 'USDC') => `${plainDecimal(figure)} ${coin}`;
  const mark = (figure: string) => coins(figure);
  const sign = (direction: string, figure: string) => (dec(plainDecimal(figure)) === ZERO ? '' : direction);
  const at = (iso: string) => when(new Date(iso));
  const done = (iso: string) => `${at(iso)} · ${t('doneWord')}`;

  const lines: Line[] = [];
  for (const credit of arrivals.resource.status === 'ready' ? (arrivals.resource.data?.value ?? []) : []) {
    lines.push({
      key: `in:${credit.arrivalId}`,
      at: credit.arrivedAt,
      icon: 'deposit',
      name: t('movedIn'),
      sub: done(credit.arrivedAt),
      sign: sign(PLUS, credit.amount),
      value: mark(credit.amount),
      marks: { 'data-pq-arrival': credit.kind },
      valueMarks: { 'data-pq-arrived': true },
    });
    if (credit.accountFee)
      lines.push({
        key: `fee:${credit.arrivalId}`,
        at: credit.arrivedAt,
        icon: 'fees',
        name: t('openingFeeAt', { when: at(credit.arrivedAt) }),
        sub: t('accountFee'),
        sign: sign(MINUS, credit.accountFee),
        value: mark(credit.accountFee),
        marks: { 'data-pq-arrival-fee': credit.arrivalId },
        valueMarks: { 'data-pq-account-fee': true },
      });
  }
  for (const send of departures.resource.status === 'ready' ? (departures.resource.data?.value ?? []) : []) {
    const to = send.destination?.toLowerCase();
    lines.push({
      key: `out:${send.departureId}`,
      at: send.leftAt,
      icon: 'withdraw',
      name:
        to === USDC_SYSTEM_ADDRESS
          ? t('movedToEvm')
          : send.destination
            ? t('withdrawnTo', { to: short(send.destination) })
            : t('totalsOut'),
      sub: done(send.leftAt),
      sign: sign(MINUS, send.amount),
      value: mark(send.amount),
      note: send.accountFee ? (
        <>
          {t('feeWord')} <span data-pq-send-fee>{coins(send.accountFee, send.accountFeeAsset)}</span>
        </>
      ) : undefined,
      marks: { 'data-pq-departure': to ?? '' },
      valueMarks: { 'data-pq-sent': true },
    });
  }
  lines.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const ins = arrivals.resource.status === 'ready' ? (arrivals.resource.data?.value ?? null) : null;
  const outs = departures.resource.status === 'ready' ? (departures.resource.data?.value ?? null) : null;
  const toEvm = (destination: string | null) => destination?.toLowerCase() === USDC_SYSTEM_ADDRESS;
  const movedIn = ins ? total(ins.map((c) => c.amount)) : null;
  const withdrawn = outs ? total(outs.filter((s) => !toEvm(s.destination)).map((s) => s.amount)) : null;
  const evm = outs ? total(outs.filter((s) => toEvm(s.destination)).map((s) => s.amount)) : null;
  // The totals are dollars: a fee paid in another coin stands on its own line only.
  const fees = outs ? total(outs.map((s) => (s.accountFeeAsset ? undefined : s.accountFee))) : null;
  const left = [withdrawn, evm, fees].reduce<bigint | null>(
    (sum, part) => (sum === null || part === null ? null : sub(sum, part)),
    movedIn,
  );
  const totals: Pair[] = [
    { key: 'in', label: t('totalsIn'), value: <span data-pq-total-in>{signed(movedIn)}</span> },
    { key: 'out', label: t('totalsOut'), value: signed(withdrawn === null ? null : -withdrawn) },
    { key: 'evm', label: t('totalsEvm'), value: signed(evm === null ? null : -evm) },
    { key: 'fees', label: t('totalsFees'), value: <span data-pq-total-fees>{signed(fees === null ? null : -fees)}</span> },
    { key: 'net', label: t('totalsNet'), value: <span data-pq-total-net>{signed(left)}</span>, kind: 'total' },
    { key: 'moves', label: t('totalsMoves'), value: ins && outs ? num.count(ins.length + outs.length) : UNKNOWN },
  ];

  const unread = (r: typeof arrivals | typeof departures) =>
    r.resource.status === 'failed' && r.resource.failure.code !== 'trade.venue.not_offered';
  const reading =
    door.resource.status === 'loading' || (ready && (arrivals.resource.status === 'loading' || departures.resource.status === 'loading'));
  const shown = beside === undefined ? SHOWN : SHOWN_WIDE;
  return (
    <>
      <div data-pq-activity>
        <Panel
          title={t('activityTitle')}
          action={
            lines.length > 0 ? (
              <PanelLink plain onPress={() => setAll(true)}>
                {t('activityAll')}
              </PanelLink>
            ) : undefined
          }
        >
          {door.resource.status === 'failed' ? <Unread name={t('doorUnread')} onRetry={door.reload} /> : null}
          {unread(arrivals) ? <Unread name={t('arrivalsUnread')} onRetry={arrivals.reload} /> : null}
          {unread(departures) ? <Unread name={t('sentUnread')} onRetry={departures.reload} /> : null}
          {reading ? <Skel rows={2} label={t('reading')} /> : null}
          {!reading && lines.length === 0 && door.resource.status !== 'failed' ? <PLine>{t('activityNone')}</PLine> : null}
          {lines.length > 0 ? <ActivityRows lines={lines.slice(0, shown)} /> : null}
        </Panel>
        {all ? (
          <Sheet title={t('activityTitle')} onClose={() => setAll(false)} test={false}>
            <ActivityRows lines={lines} />
          </Sheet>
        ) : null}
      </div>
      {beside === undefined ? null : (
        <PaneRow cols="1fr 1fr">
          <Panel title={t('totalsTitle')} testId="pq-totals">
            {reading ? <Skel rows={3} label={t('reading')} /> : <Pairs items={totals} label={t('totalsTitle')} />}
          </Panel>
          {beside}
        </PaneRow>
      )}
    </>
  );
}

function ActivityRows({ lines }: { lines: readonly Line[] }) {
  return (
    <Rows>
      {lines.map((line) => (
        <li key={line.key} {...line.marks}>
          <Row
            lead={<Icon name={line.icon} small />}
            name={line.name}
            sub={line.sub}
            value={
              <span className="app-amt">
                {line.sign}
                <span {...line.valueMarks}>{line.value}</span>
              </span>
            }
            note={line.note}
          />
        </li>
      ))}
    </Rows>
  );
}
