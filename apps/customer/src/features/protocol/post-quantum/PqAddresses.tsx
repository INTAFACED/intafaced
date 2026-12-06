import { useMemo, useState } from 'react';
import { z } from 'zod';
import { localeDateTime } from '@intafaced/i18n/display';
import { Button, Field, Tag } from '@intafaced/ui/lit';
import type { Refusal } from '@intafaced/ui/lit/templates';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import { leaveTo, navigate } from '../../../app/location';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useNow } from '../../../shared/use-now';
import { addressApprovalFrom, addressApprovalLink, LIVE_ADDRESS_DELAY_SECONDS } from './pq-address-approval';
import { signedBack } from './pq-approval';
import { createPostQuantumApi } from './post-quantum-api';
import { postQuantumCopy, waitText } from './post-quantum-copy';
import { POST_QUANTUM_PATH } from './signing-link';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

/**
 * The round trip to the signing page for one address: what was asked, and the visit it belongs to. Only public values:
 * kept in this tab's sessionStorage until the page that comes back has used it, whatever the answer.
 */
const TRIP_KEY = 'intafaced.pq-address-trip';
const tripSchema = z.object({
  visit: z.string().regex(/^[0-9a-f]{32}$/),
  userId: z.string(),
  account: z.string(),
  action: z.enum(['add', 'cancel']),
  to: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  deadline: z.string(),
});
type Trip = z.infer<typeof tripSchema>;

function readTrip(): Trip | null {
  try {
    const parsed = tripSchema.safeParse(JSON.parse(sessionStorage.getItem(TRIP_KEY) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
const keepTrip = (trip: Trip) => sessionStorage.setItem(TRIP_KEY, JSON.stringify(trip));
const dropTrip = () => sessionStorage.removeItem(TRIP_KEY);

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** How often the list looks at the clock, so a waiting address turns usable on screen when its wait ends. */
const TICK_MS = 5_000;

/**
 * J-wallet-27 #5 in the post-quantum room: the account's withdrawal addresses, the only places money ever leaves to. Adding
 * one, or cancelling one, is approved by one of the person's passkeys on the signing page; the account keeps the list on
 * the chain and makes a new address wait before it is usable. Each address shows when its wait ends, read from the chain.
 */
export function PqAddresses(props: { api: ApiClient; userId: string; account: ProtocolPqAccount; onRefusal: (r: Refusal | null) => void }) {
  const { api, userId, account, onRefusal } = props;
  const { t } = postQuantumCopy.useCopy();
  const owner = account.address.toLowerCase();
  const pq = useMemo(() => createPostQuantumApi(api), [api]);
  const now = useNow(TICK_MS);
  const [epoch, setEpoch] = useState(0);
  const list = useResource((signal) => pq.withdrawalAddresses(signal), `pq-addresses:${owner}:${epoch}`);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [back] = useState(() => {
    const trip = readTrip();
    const signed = trip && trip.userId === userId && trip.account === owner ? signedBack(window.location.hash, trip.visit) : null;
    return trip && signed ? { trip, signed } : null;
  });

  const refused = (title: string, failure: Failed) =>
    onRefusal({
      variant: 'refused',
      title,
      body: failure.message && failure.code ? failure.message : t('otherBody'),
      ...(failure.code ? { reference: failure.code } : {}),
    });

  async function once(what: string, work: () => Promise<void>) {
    setBusy(what);
    onRefusal(null);
    await work().catch(() => onRefusal({ variant: 'unreachable', title: t('otherTitle'), body: t('otherBody') }));
    setBusy(null);
  }

  /** Add or cancel: the account's prepared fields, then the signing page, where one passkey approves them. */
  const ask = (action: 'add' | 'cancel', address: string) =>
    once(`${action}:${address.toLowerCase()}`, async () => {
      const title = action === 'add' ? t('addressRefusedTitle') : t('cancelAddressRefusedTitle');
      if (!ADDRESS.test(address)) return onRefusal({ variant: 'refused', title: t('addressBadTitle'), body: t('addressBadBody') });
      const prepared = await pq.withdrawalAddressPrepare(action, address);
      if (!prepared.ok) return refused(title, prepared);
      const visit = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      keepTrip({ visit, userId, account: owner, action, to: prepared.data.to, deadline: prepared.data.deadline });
      leaveTo(addressApprovalLink(window.location.origin, visit, addressApprovalFrom(prepared.data, account)));
    });

  /** Back from the signing page: the account checks the signature and updates its list on the chain. */
  useWhenSet(back, ({ trip, signed }) => {
    navigate(POST_QUANTUM_PATH, true);
    void once('approving', async () => {
      const sent = await pq.withdrawalAddressSend({ action: trip.action, to: trip.to, deadline: trip.deadline, ...signed });
      dropTrip();
      if (!sent.ok) return refused(trip.action === 'add' ? t('addressRefusedTitle') : t('cancelAddressRefusedTitle'), sent);
      if (trip.action === 'add') setTo('');
      setEpoch((n) => n + 1);
    });
  });

  const read = list.resource.status === 'ready' ? list.resource.data : null;
  const wait = read ? waitText(read.delaySeconds, t) : '';
  return (
    <section data-pq-addresses aria-label={t('addressesTitle')}>
      <h2>{t('addressesTitle')}</h2>
      {read ? <p>{t('addressesAbout', { wait })}</p> : null}
      {read && Number(read.delaySeconds) < LIVE_ADDRESS_DELAY_SECONDS ? <p data-pq-test-wait>{t('addressesTestWait', { wait })}</p> : null}
      {busy === 'approving' ? <p role="status">{t('addressApproving')}</p> : null}
      {list.resource.status === 'failed' ? <p data-pq-addresses-unread>{t('addressesUnread')}</p> : null}
      {read && read.addresses.length === 0 ? <p>{t('addressesNone')}</p> : null}
      {read && read.addresses.length > 0 ? (
        <ul>
          {read.addresses.map(({ address, usableAt }) => {
            const at = new Date(Number(usableAt) * 1000);
            const waiting = at.getTime() > now;
            return (
              <li key={address} data-pq-withdrawal-address={address.toLowerCase()}>
                <dl className="lt-kv">
                  <div>
                    <dt>{t('withdrawalAddress')}</dt>
                    <dd>{address}</dd>
                  </div>
                  <div>
                    <dt>{t('status')}</dt>
                    <dd data-pq-address-status={waiting ? 'waiting' : 'usable'}>
                      <Tag tone="neutral">{waiting ? t('addressWaiting') : t('addressUsable')}</Tag>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('usableFrom')}</dt>
                    <dd data-pq-usable-at={at.toISOString()}>{localeDateTime(at)}</dd>
                  </div>
                </dl>
                {waiting ? (
                  <Button
                    aria-busy={busy === `cancel:${address.toLowerCase()}` || undefined}
                    disabled={busy !== null}
                    onClick={() => void ask('cancel', address)}
                  >
                    {t('cancelAddress')}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      <Field label={t('newAddress')} value={to} onChange={(e) => setTo(e.target.value.trim())} />
      <Button tone="primary" aria-busy={busy?.startsWith('add:') || undefined} disabled={busy !== null} onClick={() => void ask('add', to)}>
        {t('addAddress')}
      </Button>
    </section>
  );
}
