import { useMemo, useState, type ReactNode } from 'react';
import { sleep } from '@intafaced/contracts/sleep';
import { Lines, OptRow, PLine, Skel, StatusWord, TextField, Sheet } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/app';
import type { ProtocolPqAccount, ProtocolPqEvmMoveSend, ProtocolPqWithdrawSend } from '@intafaced/contracts/protocol-pq-account';
import type { VenueDepartures } from '@intafaced/contracts/protocol-venue-account';
import { leaveTo, navigate } from '../../../app/location';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useNow } from '../../../shared/use-now';
import { createTradingSessionApi } from '../embedded-wallet/trading-session';
import { canonicalAmount, plainDecimal } from '../venue-wallet/venue-account-api';
import { signedBack } from './pq-approval';
import { evmMoveApprovalFrom, evmMoveApprovalLink } from './pq-evm-move-approval';
import { dropEvmTrip, keepEvmTrip, readEvmTrip } from './pq-evm-trip';
import { weiOf, withdrawApprovalFrom, withdrawApprovalLink } from './pq-withdraw-approval';
import { venueApi } from '../../trade';
import { createPostQuantumApi } from './post-quantum-api';
import { postQuantumCopy } from './post-quantum-copy';
import { Addr, PressKey, Unread } from './pq-parts';
import { POST_QUANTUM_PATH } from './signing-link';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Departure = VenueDepartures['value'][number];

const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';
const READ_BACK_MS = 1_000;
const READ_BACK_TRIES = 60;
const TICK_MS = 5_000;

interface Move {
  readonly amount: string;
  readonly chain: ProtocolPqEvmMoveSend;
  readonly venue: Departure | null;
  readonly evm: string | null;
}

export function PqEvmSide(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  sheetRefusal?: ReactNode;
  onClose: () => void;
  onRefusal: (r: Refusal | null) => void;
  onMoved: () => void;
}) {
  const { api, userId, account, sheetRefusal, onClose, onRefusal, onMoved } = props;
  const { t } = postQuantumCopy.useCopy();
  const owner = account.address.toLowerCase();
  const pq = useMemo(() => createPostQuantumApi(api), [api]);
  const money = useMemo(() => venueApi(api), [api]);
  const venue = useMemo(() => createTradingSessionApi(api), [api]);
  const now = useNow(TICK_MS);
  const [epoch, setEpoch] = useState(0);
  const door = useResource((signal) => venue.door(signal), `pq-evm-door:${userId}`);
  const ready = door.resource.status === 'ready' && door.resource.data.enabled && door.resource.data.available ? door.resource.data : null;
  const list = useResource((signal) => pq.withdrawalAddresses(signal), `pq-evm-list:${owner}:${epoch}`);
  const departures = useResource(
    (signal) => (ready ? money.departures(owner, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-evm-departures:${owner}:${ready ? 'on' : 'off'}:${epoch}`,
  );
  const [moveAmount, setMoveAmount] = useState('');
  const [outAmount, setOutAmount] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [move, setMove] = useState<Move | null>(null);
  const [out, setOut] = useState<ProtocolPqWithdrawSend | null>(null);
  const [back] = useState(() => {
    const trip = readEvmTrip();
    const signed = trip && trip.userId === userId && trip.account === owner ? signedBack(window.location.hash, trip.visit) : null;
    return trip && signed ? { trip, signed } : null;
  });
  const mark = (figure: string) => `${plainDecimal(figure)} USDC`;

  const refused = (title: string, failure: Failed) => {
    const left = list.resource.status === 'ready' ? mark(list.resource.data.leftToday) : null;
    const named: Record<string, string | null> = {
      'protocol.pq_address_not_listed': t('withdrawNotListedBody'),
      'protocol.pq_address_waiting': t('withdrawWaitingBody'),
      'protocol.pq_withdraw_amount': t('withdrawAmountBody'),
      'protocol.pq_withdraw_over_limit': left ? t('withdrawOverLimitBody', { left }) : null,
      'protocol.pq_evm_units': t('evmUnitsBody'),
      'protocol.pq_evm_short': t('evmShortBody'),
      'protocol.pq_signature': t('withdrawSignatureBody'),
      'protocol.pq_account_expired': t('withdrawExpiredBody'),
    };
    onRefusal({
      variant: 'refused',
      title,
      body: (failure.code ? named[failure.code] : null) ?? (failure.message && failure.code ? failure.message : t('otherBody')),
      ...(failure.code ? { reference: failure.code } : {}),
    });
  };

  async function once(what: string, title: string, work: () => Promise<void>) {
    setBusy(what);
    onRefusal(null);
    await work().catch(() => onRefusal({ variant: 'unreachable', title, body: t('otherBody') }));
    setBusy(null);
  }

  const visitWord = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const amountOf = (raw: string) => {
    const value = canonicalAmount(raw);
    return value !== null && weiOf(value) !== null && /[1-9]/.test(value) ? value : null;
  };

  const askMove = () =>
    once('move', t('evmMoveRefusedTitle'), async () => {
      const value = amountOf(moveAmount);
      if (!ready || value === null)
        return onRefusal({ variant: 'refused', title: t('withdrawAmountTitle'), body: t('withdrawAmountBody') });
      const listed =
        departures.resource.status === 'ready'
          ? (departures.resource.data?.value.length ?? null)
          : departures.resource.status === 'failed' && departures.resource.failure.code === 'trade.venue.not_offered'
            ? 0
            : null;
      const held = list.resource.status === 'ready' ? list.resource.data.evmBalance : null;
      if (listed === null || held === null)
        return onRefusal({ variant: 'unreachable', title: t('evmMoveRefusedTitle'), body: t('departuresUnread') });
      const prepared = await pq.evmMovePrepare(value);
      if (!prepared.ok) return refused(t('evmMoveRefusedTitle'), prepared);
      const visit = visitWord();
      keepEvmTrip({
        kind: 'move',
        visit,
        userId,
        account: owner,
        amount: prepared.data.amount,
        deadline: prepared.data.deadline,
        before: listed,
        evmBefore: held,
      });
      leaveTo(evmMoveApprovalLink(window.location.origin, visit, evmMoveApprovalFrom(prepared.data, ready.test, account)));
    });

  const askOut = (to: string) =>
    once(`out:${to.toLowerCase()}`, t('withdrawRefusedTitle'), async () => {
      const value = amountOf(outAmount);
      if (!ready || value === null)
        return onRefusal({ variant: 'refused', title: t('withdrawAmountTitle'), body: t('withdrawAmountBody') });
      const prepared = await pq.withdrawPrepare(to, value, 'evm');
      if (!prepared.ok) return refused(t('withdrawRefusedTitle'), prepared);
      const visit = visitWord();
      keepEvmTrip({
        kind: 'withdraw',
        visit,
        userId,
        account: owner,
        to: prepared.data.to,
        amount: prepared.data.amount,
        deadline: prepared.data.deadline,
      });
      leaveTo(withdrawApprovalLink(window.location.origin, visit, withdrawApprovalFrom(prepared.data, ready.test, account)));
    });

  async function readBack(sent: { amount: string; before: number; evmBefore: string; chain: ProtocolPqEvmMoveSend }) {
    const wei = weiOf(plainDecimal(sent.amount));
    const was = weiOf(plainDecimal(sent.evmBefore));
    let found: Move = { amount: sent.amount, chain: sent.chain, venue: null, evm: null };
    for (let i = 0; i < READ_BACK_TRIES && wei !== null && was !== null; i += 1) {
      if (!found.venue) {
        const read = await money.departures(owner);
        const departure = read.ok
          ? (read.data.value
              .slice(sent.before)
              .find((d) => d.destination?.toLowerCase() === USDC_SYSTEM_ADDRESS && weiOf(plainDecimal(d.amount)) === wei) ?? null)
          : null;
        if (departure) found = { ...found, venue: departure };
      }
      if (!found.evm) {
        const read = await pq.withdrawalAddresses();
        const balance = read.ok ? read.data.evmBalance : null;
        const held = balance === null ? null : weiOf(plainDecimal(balance));
        if (balance !== null && held !== null && held >= was + wei) found = { ...found, evm: balance };
      }
      setMove(found);
      if (found.venue && found.evm) {
        setEpoch((n) => n + 1);
        onMoved();
        return;
      }
      await sleep(READ_BACK_MS);
    }
  }

  useWhenSet(back, ({ trip, signed }) => {
    navigate(POST_QUANTUM_PATH, true);
    if (trip.kind === 'move')
      return void once('moving', t('evmMoveRefusedTitle'), async () => {
        const sent = await pq.evmMoveSend({ amount: trip.amount, deadline: trip.deadline, ...signed });
        dropEvmTrip();
        if (!sent.ok) return refused(t('evmMoveRefusedTitle'), sent);
        setMove({ amount: trip.amount, chain: sent.data, venue: null, evm: null });
        await readBack({ amount: trip.amount, before: trip.before, evmBefore: trip.evmBefore, chain: sent.data });
      });
    void once('sending', t('withdrawRefusedTitle'), async () => {
      const sent = await pq.withdrawSend({ to: trip.to, amount: trip.amount, from: 'evm', deadline: trip.deadline, ...signed });
      dropEvmTrip();
      if (!sent.ok) return refused(t('withdrawRefusedTitle'), sent);
      setOut(sent.data);
      setEpoch((n) => n + 1);
      onMoved();
    });
  });

  const read = list.resource.status === 'ready' ? list.resource.data : null;
  const countsLoading = departures.resource.status === 'loading' || list.resource.status === 'loading';
  const usable = read ? read.addresses.filter((a) => Number(a.usableAt) * 1000 <= now) : [];
  return (
    <div data-pq-evm>
      <Sheet title={t('evmTitle')} onClose={onClose} test={ready?.test ?? false}>
        {sheetRefusal}
        <PLine>{t('evmAbout')}</PLine>
        {read ? (
          <Lines
            lines={[
              {
                label: t('evmBalance'),
                value: (
                  <span className="app-amt" data-pq-evm-balance>
                    {mark(read.evmBalance)}
                  </span>
                ),
              },
              {
                label: t('leftToday'),
                value: (
                  <span className="app-amt" data-pq-evm-left-today>
                    {mark(read.leftToday)}
                  </span>
                ),
              },
            ]}
          />
        ) : list.resource.status === 'failed' ? (
          <Unread name={t('limitUnread')} onRetry={list.reload} />
        ) : (
          <Skel rows={1} label={t('reading')} />
        )}
        {move ? <MoveShown move={move} mark={mark} t={t} checking={busy === 'moving'} /> : null}
        {out ? (
          <div className="app-optrow" data-pq-evm-withdrawal="done" role="status">
            <StatusWord tone="done">{t('evmWithdrawDone')}</StatusWord>
            <p className="app-label app-t2">{t('evmWithdrawDoneBody')}</p>
            <div className="app-box">
              <Lines
                lines={[
                  {
                    label: t('sent'),
                    value: (
                      <span className="app-amt" data-pq-evm-withdrawal-amount>
                        {mark(out.amount)}
                      </span>
                    ),
                  },
                  { label: t('withdrawalAddress'), value: <Addr>{out.to}</Addr> },
                  { label: t('chainTx'), value: <Addr marks={{ 'data-pq-evm-withdrawal-tx': true }}>{out.txHash}</Addr> },
                ]}
              />
            </div>
          </div>
        ) : busy === 'sending' ? (
          <p role="status" className="app-pline">
            {t('evmWithdrawing')}
          </p>
        ) : null}
        {ready ? (
          <>
            <div className="app-optrow" data-pq-evm-move>
              <TextField
                label={t('evmMoveAmount')}
                inputMode="decimal"
                autoComplete="off"
                value={moveAmount}
                onChange={(e) => setMoveAmount(e.target.value)}
              />
              <div>
                <PressKey off={busy !== null || countsLoading} busy={busy === 'move'} onPress={() => void askMove()}>
                  {t('evmMove')}
                </PressKey>
              </div>
            </div>
            <div className="app-optrow">
              <TextField
                label={t('evmWithdrawAmount')}
                inputMode="decimal"
                autoComplete="off"
                value={outAmount}
                onChange={(e) => setOutAmount(e.target.value)}
              />
              {read && usable.length === 0 ? <p className="app-label app-t2">{t('withdrawNoUsable')}</p> : null}
            </div>
            <ul className="app-rows">
              {usable.map(({ address }) => (
                <li key={address} data-pq-evm-withdraw-to={address.toLowerCase()}>
                  <OptRow name={<Addr>{address}</Addr>}>
                    <div>
                      <PressKey off={busy !== null} busy={busy === `out:${address.toLowerCase()}`} onPress={() => void askOut(address)}>
                        {t('evmWithdrawTo')}
                      </PressKey>
                    </div>
                  </OptRow>
                </li>
              ))}
            </ul>
          </>
        ) : door.resource.status === 'loading' ? (
          <Skel rows={1} label={t('reading')} />
        ) : door.resource.status === 'failed' ? (
          <Unread name={t('doorUnread')} onRetry={door.reload} />
        ) : (
          <p className="app-pline" data-pq-door="off">
            {t('withdrawDoorOff')}
          </p>
        )}
      </Sheet>
    </div>
  );
}

function MoveShown(props: {
  move: Move;
  mark: (figure: string) => string;
  t: ReturnType<typeof postQuantumCopy.useCopy>['t'];
  checking: boolean;
}) {
  const { move, mark, t, checking } = props;
  const done = move.venue !== null && move.evm !== null;
  return (
    <div className="app-optrow" data-pq-evm-move-state={done ? 'done' : 'pending'} role="status">
      <StatusWord tone={done ? 'done' : 'waiting'}>{done ? t('evmMoveDone') : t('evmMovePending')}</StatusWord>
      <p className="app-label app-t2">{done ? t('evmMoveDoneBody') : checking ? t('evmMovePendingBody') : t('evmMoveUnreported')}</p>
      <div className="app-box">
        <Lines
          lines={[
            {
              label: t('evmMoved'),
              value: (
                <span className="app-amt" data-pq-evm-move-amount>
                  {mark(move.venue?.amount ?? move.amount)}
                </span>
              ),
            },
            ...(move.evm !== null
              ? [
                  {
                    label: t('evmBalance'),
                    value: (
                      <span className="app-amt" data-pq-evm-move-held>
                        {mark(move.evm)}
                      </span>
                    ),
                  },
                ]
              : []),
            { label: t('chainTx'), value: <Addr marks={{ 'data-pq-evm-move-tx': true }}>{move.chain.txHash}</Addr> },
          ]}
        />
      </div>
    </div>
  );
}
