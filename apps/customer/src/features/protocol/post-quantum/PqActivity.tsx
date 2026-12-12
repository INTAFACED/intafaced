import { useMemo, useState, type ReactNode } from 'react';
import { Icon, Panel, PanelLink, PLine, Row, Rows, Sheet, Skel, type IconName } from '@intafaced/ui/app';
import { MINUS, PLUS } from '../../../data';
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

export function PqActivity(props: { api: ApiClient; userId: string; account: ProtocolPqAccount; moved: number }) {
  const { api, userId, account, moved } = props;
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
  const mark = (figure: string) => (ready?.test ? `TEST ${plainDecimal(figure)} USDC` : `${plainDecimal(figure)} USDC`);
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
      sign: PLUS,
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
        sign: MINUS,
        value: mark(credit.accountFee),
        marks: { 'data-pq-arrival-fee': credit.arrivalId },
        valueMarks: { 'data-pq-account-fee': true },
      });
  }
  for (const send of departures.resource.status === 'ready' ? (departures.resource.data?.value ?? []) : []) {
    const toEvm = send.destination.toLowerCase() === USDC_SYSTEM_ADDRESS;
    lines.push({
      key: `out:${send.departureId}`,
      at: send.leftAt,
      icon: 'withdraw',
      name: toEvm ? t('movedToEvm') : t('withdrawnTo', { to: short(send.destination) }),
      sub: done(send.leftAt),
      sign: MINUS,
      value: mark(send.amount),
      note: send.accountFee ? (
        <>
          {t('feeWord')} <span data-pq-send-fee>{mark(send.accountFee)}</span>
        </>
      ) : undefined,
      marks: { 'data-pq-departure': send.destination.toLowerCase() },
      valueMarks: { 'data-pq-sent': true },
    });
  }
  lines.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  const unread = (r: typeof arrivals | typeof departures) =>
    r.resource.status === 'failed' && r.resource.failure.code !== 'trade.venue.not_offered';
  const reading =
    door.resource.status === 'loading' || (ready && (arrivals.resource.status === 'loading' || departures.resource.status === 'loading'));
  return (
    <div data-pq-activity>
      <Panel
        title={t('activityTitle')}
        action={
          lines.length > 0 ? (
            <PanelLink chevron={false} onPress={() => setAll(true)}>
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
        {lines.length > 0 ? <ActivityRows lines={lines.slice(0, SHOWN)} /> : null}
      </Panel>
      {all ? (
        <Sheet title={t('activityTitle')} onClose={() => setAll(false)} test={false}>
          <ActivityRows lines={lines} />
        </Sheet>
      ) : null}
    </div>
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
