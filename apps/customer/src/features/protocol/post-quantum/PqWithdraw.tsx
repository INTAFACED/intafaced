import { useMemo, useState, type ReactNode } from 'react';
import { sleep } from '@intafaced/contracts/sleep';
import { Figures, Lines, OptRow, PLine, Skel, StatusWord, TextField, Sheet, PanelLink } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/app';
import type { ProtocolPqAccount, ProtocolPqWithdrawSend } from '@intafaced/contracts/protocol-pq-account';
import type { VenueDepartures } from '@intafaced/contracts/protocol-venue-account';
import { leaveTo, navigate } from '../../../app/location';
import { UNKNOWN } from '../../../data';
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
import { Addr, PressKey, Unread, when } from './pq-parts';
import { POST_QUANTUM_PATH } from './signing-link';

const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Departure = VenueDepartures['value'][number];

const READ_BACK_MS = 1_000;
const READ_BACK_TRIES = 60;
const TICK_MS = 5_000;

const coins = (figure: string, coin = 'USDC') => `${plainDecimal(figure)} ${coin}`;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function sendOf(departures: readonly Departure[], sent: { to: string; amount: string; before: number }): Departure | null {
  const wei = weiOf(plainDecimal(sent.amount));
  return (
    departures
      .slice(sent.before)
      .find((d) => d.destination?.toLowerCase() === sent.to.toLowerCase() && wei !== null && weiOf(plainDecimal(d.amount)) === wei) ?? null
  );
}

interface Pending {
  readonly to: string;
  readonly amount: string;
  readonly before: number;
  readonly chain: ProtocolPqWithdrawSend;
  readonly venue: Departure | null;
}

export function PqWithdraw(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  sheetRefusal?: ReactNode;
  onClose: () => void;
  onEvm: () => void;
  onTrading: () => void;
  onRefusal: (r: Refusal | null) => void;
  onMoved: () => void;
}) {
  const { api, userId, account, sheetRefusal, onClose, onEvm, onTrading, onRefusal, onMoved } = props;
  const { t } = postQuantumCopy.useCopy();
  const owner = account.address.toLowerCase();
  const pq = useMemo(() => createPostQuantumApi(api), [api]);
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
  const mark = (figure: string) => coins(figure);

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

  const ask = (to: string) =>
    once(`withdraw:${to.toLowerCase()}`, async () => {
      if (!ADDRESS.test(to)) return onRefusal({ variant: 'refused', title: t('addressBadTitle'), body: t('addressBadBody') });
      const value = canonicalAmount(amount);
      if (!ready || value === null || weiOf(value) === null || !/[1-9]/.test(value))
        return onRefusal({ variant: 'refused', title: t('withdrawAmountTitle'), body: t('withdrawAmountBody') });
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
  const sendsOutLoading = departures.resource.status === 'loading';
  const usable = read ? read.addresses.filter((a) => Number(a.usableAt) * 1000 <= now) : [];
  const sends = departures.resource.status === 'ready' ? (departures.resource.data?.value ?? []) : [];
  return (
    <div data-pq-withdraw>
      <Sheet title={t('withdrawTitle')} onClose={onClose} test={ready?.test ?? false}>
        {sheetRefusal}
        <PLine>{t('withdrawAbout')}</PLine>
        {read ? (
          <Figures
            items={[
              { label: t('dayLimit'), value: <span data-pq-day-limit>{mark(read.dayLimit)}</span> },
              { label: t('leftToday'), value: <span data-pq-left-today>{mark(read.leftToday)}</span> },
            ]}
          />
        ) : list.resource.status === 'failed' ? (
          <Unread name={t('limitUnread')} onRetry={list.reload} />
        ) : (
          <Skel rows={1} label={t('reading')} />
        )}
        {pending ? <PendingSend pending={pending} mark={mark} t={t} checking={busy === 'sending'} /> : null}
        {ready ? (
          <>
            <div className="app-optrow">
              <TextField
                label={t('withdrawAmount')}
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              {read && usable.length === 0 ? <p className="app-label app-t2">{t('withdrawNoUsable')}</p> : null}
            </div>
            <ul className="app-rows">
              {usable.map(({ address }) => (
                <li key={address} data-pq-withdraw-to={address.toLowerCase()}>
                  <OptRow name={<Addr>{address}</Addr>}>
                    <div>
                      <PressKey
                        off={busy !== null || sendsOutLoading}
                        busy={busy === `withdraw:${address.toLowerCase()}`}
                        onPress={() => void ask(address)}
                      >
                        {t('withdrawTo')}
                      </PressKey>
                    </div>
                  </OptRow>
                </li>
              ))}
            </ul>
            <div className="app-optrow" data-pq-withdraw-other>
              <TextField
                label={t('withdrawOther')}
                autoComplete="off"
                spellCheck={false}
                value={other}
                onChange={(e) => setOther(e.target.value.trim())}
              />
              <div>
                <PressKey
                  off={busy !== null || sendsOutLoading}
                  busy={other !== '' && busy === `withdraw:${other.toLowerCase()}`}
                  onPress={() => void ask(other)}
                >
                  {t('withdrawToOther')}
                </PressKey>
              </div>
            </div>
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
        {departures.resource.status === 'failed' && departures.resource.failure.code !== 'trade.venue.not_offered' ? (
          <Unread name={t('sentUnread')} onRetry={departures.reload} />
        ) : null}
        {sends.length > 0 ? (
          <div className="app-optrow">
            <h3 className="app-label app-t2">{t('departuresTitle')}</h3>
            <ul className="app-rows app-box" data-pq-departures>
              {[...sends].reverse().map((send) => (
                <li key={send.departureId} data-pq-departure={send.destination?.toLowerCase() ?? ''}>
                  <Lines
                    lines={[
                      {
                        label: t('sent'),
                        value: (
                          <span className="app-amt" data-pq-sent>
                            {mark(send.amount)}
                          </span>
                        ),
                      },
                      {
                        label: t('withdrawalAddress'),
                        value:
                          send.destination === null ? (
                            UNKNOWN
                          ) : send.destination.toLowerCase() === USDC_SYSTEM_ADDRESS ? (
                            t('toEvmSide')
                          ) : (
                            <Addr>{send.destination}</Addr>
                          ),
                      },
                      ...(send.accountFee
                        ? [
                            {
                              label: t('sendFee'),
                              value: (
                                <span className="app-amt" data-pq-send-fee>
                                  {coins(send.accountFee, send.accountFeeAsset)}
                                </span>
                              ),
                            },
                          ]
                        : []),
                      { label: t('sentAt'), value: when(new Date(send.leftAt)) },
                    ]}
                  />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <PLine top>
          <PanelLink onPress={onEvm}>{t('evmOpen')}</PanelLink>
        </PLine>
        <PLine>
          <PanelLink onPress={onTrading}>{t('tradingTitle')}</PanelLink>
        </PLine>
      </Sheet>
    </div>
  );
}

function PendingSend(props: {
  pending: Pending;
  mark: (figure: string) => string;
  t: ReturnType<typeof postQuantumCopy.useCopy>['t'];
  checking: boolean;
}) {
  const { pending, mark, t, checking } = props;
  const done = pending.venue !== null;
  return (
    <div className="app-optrow" data-pq-withdrawal={done ? 'done' : 'pending'} role="status">
      <StatusWord tone={done ? 'done' : 'waiting'}>{done ? t('withdrawDone') : t('withdrawPending')}</StatusWord>
      <p className="app-label app-t2">{done ? t('withdrawDoneBody') : checking ? t('withdrawPendingBody') : t('withdrawUnreported')}</p>
      <div className="app-box">
        <Lines
          lines={[
            {
              label: t('sent'),
              value: (
                <span className="app-amt" data-pq-withdrawal-amount>
                  {mark(pending.venue?.amount ?? pending.amount)}
                </span>
              ),
            },
            { label: t('withdrawalAddress'), value: <Addr>{pending.to}</Addr> },
            ...(pending.venue
              ? [
                  {
                    label: t('sendFee'),
                    value: (
                      <span className="app-amt" data-pq-withdrawal-fee>
                        {coins(pending.venue.accountFee ?? '0', pending.venue.accountFeeAsset)}
                      </span>
                    ),
                  },
                ]
              : []),
            { label: t('chainTx'), value: <Addr marks={{ 'data-pq-withdrawal-tx': true }}>{pending.chain.txHash}</Addr> },
          ]}
        />
      </div>
    </div>
  );
}
