import { useMemo, useState } from 'react';
import { sleep } from '@intafaced/contracts/sleep';
import { Button, Field, Tag } from '@intafaced/ui/lit';
import type { Refusal } from '@intafaced/ui/lit/templates';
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
import { POST_QUANTUM_PATH } from './signing-link';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Departure = VenueDepartures['value'][number];

/** HyperCore's system address for USDC: the venue's record of a move to the HyperEVM side names it as the destination. */
const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';
/** How often, and how long, the room asks the venue and the chain whether the move it was asked for went. */
const READ_BACK_MS = 1_000;
const READ_BACK_TRIES = 60;
const TICK_MS = 5_000;

interface Move {
  readonly amount: string;
  readonly chain: ProtocolPqEvmMoveSend;
  /** The venue's own record of the move, once it lists it; null while it does not yet. */
  readonly venue: Departure | null;
  /** What the HyperEVM side holds once the chain reports the move there; null until it does. */
  readonly evm: string | null;
}

/**
 * J-wallet-27 #9 in the post-quantum room: the account's HyperEVM side, which is the same address on the HyperEVM. The person
 * moves USDC there from the account's venue balance, approved by one of their passkeys on the signing page; the account sends
 * it as the venue's own spot send to the USDC system address. It shows as pending once the chain reports the account asked,
 * and as done only once the venue lists the send and the HyperEVM side, as the chain reports it, holds the money. From
 * there it leaves only to a waited withdrawal address within the same day's limit, as its own signed action, done in the
 * one transaction the chain reports. Whatever the side holds can leave that way, so nothing there is stuck. INTAFACED
 * holds, moves and signs nothing.
 */
export function PqEvmSide(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  onRefusal: (r: Refusal | null) => void;
  onMoved: () => void;
}) {
  const { api, userId, account, onRefusal, onMoved } = props;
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
  const mark = (figure: string) => (ready?.test ? `TEST ${plainDecimal(figure)} USDC` : `${plainDecimal(figure)} USDC`);

  /** The account's refusal, named in the room's own words; anything else as the service said it. */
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

  /** The account's prepared fields, then the signing page, where one passkey approves exactly this move. */
  const askMove = () =>
    once('move', t('evmMoveRefusedTitle'), async () => {
      const value = amountOf(moveAmount);
      if (!ready || value === null)
        return onRefusal({ variant: 'refused', title: t('withdrawAmountTitle'), body: t('withdrawAmountBody') });
      // The sends the venue lists now, and what the HyperEVM side holds, so the move is told apart once both report it.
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

  /** The account's prepared fields for a send from the HyperEVM side, then the signing page. */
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

  /** Asks the venue and the chain, a while, whether the move went: done only once the venue lists it and the side holds it. */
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
              .find((d) => d.destination.toLowerCase() === USDC_SYSTEM_ADDRESS && weiOf(plainDecimal(d.amount)) === wei) ?? null)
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

  /** Back from the signing page: the account checks it all; a move waits for the venue and the chain, a send is done in one. */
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
    });
  });

  const read = list.resource.status === 'ready' ? list.resource.data : null;
  const usable = read ? read.addresses.filter((a) => Number(a.usableAt) * 1000 <= now) : [];
  return (
    <section data-pq-evm aria-label={t('evmTitle')}>
      <h2>{t('evmTitle')}</h2>
      <p>{t('evmAbout')}</p>
      {read ? (
        <dl className="lt-kv">
          <div>
            <dt>{t('evmBalance')}</dt>
            <dd data-pq-evm-balance>{mark(read.evmBalance)}</dd>
          </div>
          <div>
            <dt>{t('leftToday')}</dt>
            <dd data-pq-evm-left-today>{mark(read.leftToday)}</dd>
          </div>
        </dl>
      ) : null}
      {move ? <MoveShown move={move} mark={mark} t={t} checking={busy === 'moving'} /> : null}
      {out ? (
        <div data-pq-evm-withdrawal="done" role="status">
          <p>
            <Tag tone="neutral">{t('evmWithdrawDone')}</Tag> {t('evmWithdrawDoneBody')}
          </p>
          <dl className="lt-kv">
            <div>
              <dt>{t('sent')}</dt>
              <dd data-pq-evm-withdrawal-amount>{mark(out.amount)}</dd>
            </div>
            <div>
              <dt>{t('withdrawalAddress')}</dt>
              <dd>{out.to}</dd>
            </div>
            <div>
              <dt>{t('chainTx')}</dt>
              <dd data-pq-evm-withdrawal-tx>{out.txHash}</dd>
            </div>
          </dl>
        </div>
      ) : busy === 'sending' ? (
        <p role="status">{t('evmWithdrawing')}</p>
      ) : null}
      {ready ? (
        <>
          <div data-pq-evm-move>
            <Field label={t('evmMoveAmount')} inputMode="decimal" value={moveAmount} onChange={(e) => setMoveAmount(e.target.value)} />
            <Button tone="primary" disabled={busy !== null} aria-busy={busy === 'move' || undefined} onClick={() => void askMove()}>
              {t('evmMove')}
            </Button>
          </div>
          <Field label={t('evmWithdrawAmount')} inputMode="decimal" value={outAmount} onChange={(e) => setOutAmount(e.target.value)} />
          {usable.length === 0 ? <p>{t('withdrawNoUsable')}</p> : null}
          <ul>
            {usable.map(({ address }) => (
              <li key={address} data-pq-evm-withdraw-to={address.toLowerCase()}>
                <span>{address}</span>
                <Button
                  disabled={busy !== null}
                  aria-busy={busy === `out:${address.toLowerCase()}` || undefined}
                  onClick={() => void askOut(address)}
                >
                  {t('evmWithdrawTo')}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p data-pq-door="off">{door.resource.status === 'loading' ? '…' : t('withdrawDoorOff')}</p>
      )}
    </section>
  );
}

/** The move just sent: pending once the chain reports the account asked, done once the venue and the HyperEVM both report it. */
function MoveShown(props: {
  move: Move;
  mark: (figure: string) => string;
  t: ReturnType<typeof postQuantumCopy.useCopy>['t'];
  checking: boolean;
}) {
  const { move, mark, t, checking } = props;
  const done = move.venue !== null && move.evm !== null;
  return (
    <div data-pq-evm-move-state={done ? 'done' : 'pending'} role="status">
      <p>
        <Tag tone="neutral">{done ? t('evmMoveDone') : t('evmMovePending')}</Tag>{' '}
        {done ? t('evmMoveDoneBody') : checking ? t('evmMovePendingBody') : t('evmMoveUnreported')}
      </p>
      <dl className="lt-kv">
        <div>
          <dt>{t('evmMoved')}</dt>
          <dd data-pq-evm-move-amount>{mark(move.venue?.amount ?? move.amount)}</dd>
        </div>
        {move.evm !== null ? (
          <div>
            <dt>{t('evmBalance')}</dt>
            <dd data-pq-evm-move-held>{mark(move.evm)}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('chainTx')}</dt>
          <dd data-pq-evm-move-tx>{move.chain.txHash}</dd>
        </div>
      </dl>
    </div>
  );
}
