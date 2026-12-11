import { useMemo, useState } from 'react';
import { sleep } from '@intafaced/contracts/sleep';
import { localeDateTime } from '@intafaced/i18n/display';
import { Button, Field, Tag } from '@intafaced/ui/lit';
import type { Refusal } from '@intafaced/ui/lit/templates';
import type { ProtocolPqAccount, ProtocolPqWithdrawSend } from '@intafaced/contracts/protocol-pq-account';
import type { VenueDepartures } from '@intafaced/contracts/protocol-venue-account';
import { leaveTo, navigate } from '../../../app/location';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useNow } from '../../../shared/use-now';
import { createTradingSessionApi } from '../embedded-wallet/trading-session';
import { canonicalAmount, plainDecimal } from '../venue-wallet/venue-account-api';
import { signedBack } from './pq-approval';
import { weiOf, withdrawApprovalFrom, withdrawApprovalLink } from './pq-withdraw-approval';
import { dropWithdrawTrip, keepWithdrawTrip, readWithdrawTrip } from './pq-withdraw-trip';
import { venueApi } from '../../trade';
import { createPostQuantumApi } from './post-quantum-api';
import { postQuantumCopy } from './post-quantum-copy';
import { POST_QUANTUM_PATH } from './signing-link';

/** HyperCore's system address for USDC (J-wallet-27 #9): a send to it is a move to the account's own HyperEVM side. */
const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Departure = VenueDepartures['value'][number];

/** How often, and how long, the room asks the venue whether the send it was asked for went. */
const READ_BACK_MS = 1_000;
const READ_BACK_TRIES = 60;
/** How often the list looks at the clock, so an address turns usable on screen when its wait ends. */
const TICK_MS = 5_000;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The venue's send that this withdrawal made: after the ones listed before it, to the same address, of the same amount. */
function sendOf(departures: readonly Departure[], sent: { to: string; amount: string; before: number }): Departure | null {
  const wei = weiOf(plainDecimal(sent.amount));
  return (
    departures
      .slice(sent.before)
      .find((d) => d.destination.toLowerCase() === sent.to.toLowerCase() && wei !== null && weiOf(plainDecimal(d.amount)) === wei) ?? null
  );
}

interface Pending {
  readonly to: string;
  readonly amount: string;
  readonly before: number;
  readonly chain: ProtocolPqWithdrawSend;
  /** The venue's own record of the send, once it lists it; null while it does not yet. */
  readonly venue: Departure | null;
}

/**
 * J-wallet-27 #6 in the post-quantum room: sending USDC out of the account's venue account to one of the person's waited
 * withdrawal addresses, within the day's limit, approved by one of their passkeys on the signing page. The account sends
 * it as the venue's own spot send; it shows as pending once the chain reports the account asked, and as done only once
 * the venue lists the send, with any fee the venue took for opening the receiving account. INTAFACED holds, moves and
 * signs nothing. An address not on the list, more than is left of the day's limit, or a signature that is not one of their
 * passkeys' is refused by the account, named in the room's words, and nothing moves (#7).
 */
export function PqWithdraw(props: {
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
  // The venue's own record of the sends out, read as every own-account venue read is (the trade feature's `ownRead`).
  const money = useMemo(() => venueApi(api), [api]);
  const venue = useMemo(() => createTradingSessionApi(api), [api]);
  const now = useNow(TICK_MS);
  const [epoch, setEpoch] = useState(0);
  const door = useResource((signal) => venue.door(signal), `pq-withdraw-door:${userId}`);
  const ready = door.resource.status === 'ready' && door.resource.data.enabled && door.resource.data.available ? door.resource.data : null;
  const list = useResource((signal) => pq.withdrawalAddresses(signal), `pq-withdraw-list:${owner}:${epoch}`);
  const departures = useResource(
    (signal) => (ready ? money.departures(owner, signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-departures:${owner}:${ready ? 'on' : 'off'}:${epoch}`,
  );
  const [amount, setAmount] = useState('');
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [back] = useState(() => {
    const trip = readWithdrawTrip();
    const signed = trip && trip.userId === userId && trip.account === owner ? signedBack(window.location.hash, trip.visit) : null;
    return trip && signed ? { trip, signed } : null;
  });
  const mark = (figure: string) => (ready?.test ? `TEST ${plainDecimal(figure)} USDC` : `${plainDecimal(figure)} USDC`);

  /** The account's refusal of a withdrawal, named in the room's own words (J-wallet-27 #7); anything else as the service said it. */
  const refused = (title: string, failure: Failed) => {
    const left = list.resource.status === 'ready' ? mark(list.resource.data.leftToday) : null;
    const named: Record<string, string | null> = {
      'protocol.pq_address_not_listed': t('withdrawNotListedBody'),
      'protocol.pq_address_waiting': t('withdrawWaitingBody'),
      'protocol.pq_withdraw_amount': t('withdrawAmountBody'),
      'protocol.pq_withdraw_over_limit': left ? t('withdrawOverLimitBody', { left }) : null,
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

  async function once(what: string, work: () => Promise<void>) {
    setBusy(what);
    onRefusal(null);
    await work().catch(() => onRefusal({ variant: 'unreachable', title: t('withdrawRefusedTitle'), body: t('otherBody') }));
    setBusy(null);
  }

  /** The account's prepared fields, then the signing page, where one passkey approves exactly this send. */
  const ask = (to: string) =>
    once(`withdraw:${to.toLowerCase()}`, async () => {
      if (!ADDRESS.test(to)) return onRefusal({ variant: 'refused', title: t('addressBadTitle'), body: t('addressBadBody') });
      const value = canonicalAmount(amount);
      if (!ready || value === null || weiOf(value) === null || !/[1-9]/.test(value))
        return onRefusal({ variant: 'refused', title: t('withdrawAmountTitle'), body: t('withdrawAmountBody') });
      // The sends the venue lists now, so the one this makes is told apart; a venue that lists none counts from none.
      const listed =
        departures.resource.status === 'ready'
          ? (departures.resource.data?.value.length ?? null)
          : departures.resource.status === 'failed' && departures.resource.failure.code === 'trade.venue.not_offered'
            ? 0
            : null;
      if (listed === null) return onRefusal({ variant: 'unreachable', title: t('withdrawRefusedTitle'), body: t('departuresUnread') });
      const prepared = await pq.withdrawPrepare(to, value);
      if (!prepared.ok) return refused(t('withdrawRefusedTitle'), prepared);
      const visit = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      keepWithdrawTrip({
        visit,
        userId,
        account: owner,
        to: prepared.data.to,
        amount: prepared.data.amount,
        deadline: prepared.data.deadline,
        before: listed,
      });
      leaveTo(withdrawApprovalLink(window.location.origin, visit, withdrawApprovalFrom(prepared.data, ready.test, account)));
    });

  /** Asks the venue, a while, whether it lists the send; it is done only then. */
  async function readBack(sent: Omit<Pending, 'venue'>) {
    for (let i = 0; i < READ_BACK_TRIES; i += 1) {
      const read = await money.departures(owner);
      const found = read.ok ? sendOf(read.data.value, sent) : null;
      if (found) {
        setPending({ ...sent, venue: found });
        setEpoch((n) => n + 1);
        onMoved();
        return;
      }
      await sleep(READ_BACK_MS);
    }
  }

  /** Back from the signing page: the account checks it all and asks the venue to send; the venue's record says it went. */
  useWhenSet(back, ({ trip, signed }) => {
    navigate(POST_QUANTUM_PATH, true);
    void once('sending', async () => {
      const sent = await pq.withdrawSend({ to: trip.to, amount: trip.amount, deadline: trip.deadline, ...signed });
      dropWithdrawTrip();
      if (!sent.ok) return refused(t('withdrawRefusedTitle'), sent);
      const out = { to: trip.to, amount: trip.amount, before: trip.before, chain: sent.data };
      setPending({ ...out, venue: null });
      setEpoch((n) => n + 1);
      await readBack(out);
    });
  });

  const read = list.resource.status === 'ready' ? list.resource.data : null;
  const usable = read ? read.addresses.filter((a) => Number(a.usableAt) * 1000 <= now) : [];
  const sends = departures.resource.status === 'ready' ? (departures.resource.data?.value ?? []) : [];
  return (
    <section data-pq-withdraw aria-label={t('withdrawTitle')}>
      <h2>{t('withdrawTitle')}</h2>
      <p>{t('withdrawAbout')}</p>
      {read ? (
        <dl className="lt-kv">
          <div>
            <dt>{t('dayLimit')}</dt>
            <dd data-pq-day-limit>{mark(read.dayLimit)}</dd>
          </div>
          <div>
            <dt>{t('leftToday')}</dt>
            <dd data-pq-left-today>{mark(read.leftToday)}</dd>
          </div>
        </dl>
      ) : null}
      {pending ? <PendingSend pending={pending} mark={mark} t={t} checking={busy === 'sending'} /> : null}
      {ready ? (
        <>
          <Field label={t('withdrawAmount')} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          {usable.length === 0 ? <p>{t('withdrawNoUsable')}</p> : null}
          <ul>
            {usable.map(({ address }) => (
              <li key={address} data-pq-withdraw-to={address.toLowerCase()}>
                <span>{address}</span>
                <Button
                  tone="primary"
                  aria-busy={busy === `withdraw:${address.toLowerCase()}` || undefined}
                  disabled={busy !== null}
                  onClick={() => void ask(address)}
                >
                  {t('withdrawTo')}
                </Button>
              </li>
            ))}
          </ul>
          <div data-pq-withdraw-other>
            <Field label={t('withdrawOther')} value={other} onChange={(e) => setOther(e.target.value.trim())} />
            <Button
              disabled={busy !== null}
              aria-busy={busy === `withdraw:${other.toLowerCase()}` || undefined}
              onClick={() => void ask(other)}
            >
              {t('withdrawToOther')}
            </Button>
          </div>
        </>
      ) : (
        <p data-pq-door="off">{door.resource.status === 'loading' ? '…' : t('withdrawDoorOff')}</p>
      )}
      {sends.length > 0 ? (
        <>
          <h3>{t('departuresTitle')}</h3>
          <ul data-pq-departures>
            {[...sends].reverse().map((send) => (
              <li key={send.departureId} data-pq-departure={send.destination.toLowerCase()}>
                <dl className="lt-kv">
                  <div>
                    <dt>{t('sent')}</dt>
                    <dd data-pq-sent>{mark(send.amount)}</dd>
                  </div>
                  <div>
                    <dt>{t('withdrawalAddress')}</dt>
                    <dd>{send.destination.toLowerCase() === USDC_SYSTEM_ADDRESS ? t('toEvmSide') : send.destination}</dd>
                  </div>
                  {send.accountFee ? (
                    <div>
                      <dt>{t('sendFee')}</dt>
                      <dd data-pq-send-fee>{mark(send.accountFee)}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>{t('sentAt')}</dt>
                    <dd>{localeDateTime(new Date(send.leftAt))}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** The withdrawal just sent: pending once the chain reports the account asked, done once the venue lists the send. */
function PendingSend(props: {
  pending: Pending;
  mark: (figure: string) => string;
  t: ReturnType<typeof postQuantumCopy.useCopy>['t'];
  checking: boolean;
}) {
  const { pending, mark, t, checking } = props;
  const done = pending.venue !== null;
  return (
    <div data-pq-withdrawal={done ? 'done' : 'pending'} role="status">
      <p>
        <Tag tone="neutral">{done ? t('withdrawDone') : t('withdrawPending')}</Tag>{' '}
        {done ? t('withdrawDoneBody') : checking ? t('withdrawPendingBody') : t('withdrawUnreported')}
      </p>
      <dl className="lt-kv">
        <div>
          <dt>{t('sent')}</dt>
          <dd data-pq-withdrawal-amount>{mark(pending.venue?.amount ?? pending.amount)}</dd>
        </div>
        <div>
          <dt>{t('withdrawalAddress')}</dt>
          <dd>{pending.to}</dd>
        </div>
        {pending.venue ? (
          <div>
            <dt>{t('sendFee')}</dt>
            <dd data-pq-withdrawal-fee>{mark(pending.venue.accountFee ?? '0')}</dd>
          </div>
        ) : null}
        <div>
          <dt>{t('chainTx')}</dt>
          <dd data-pq-withdrawal-tx>{pending.chain.txHash}</dd>
        </div>
      </dl>
    </div>
  );
}
