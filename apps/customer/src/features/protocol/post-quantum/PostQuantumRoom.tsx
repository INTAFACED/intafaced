import { Suspense, useMemo, useState } from 'react';
import { Button, Tag } from '@intafaced/ui/lit';
import { FlowTemplate, type Refusal, type RoomState } from '@intafaced/ui/lit/templates';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import { leaveTo } from '../../../app/location';
import type { ApiResult } from '../../../shared/api';
import { lazyRoom } from '../../../shared/lazy-room';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createEmbeddedWalletApi } from '../embedded-wallet/embedded-wallet-api';
import { clientRefusal } from '../embedded-wallet/use-embedded-wallet';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import { embeddedWalletClient } from '../embedded-wallet/provider-client';
import { createPostQuantumApi } from './post-quantum-api';
import { postQuantumCopy } from './post-quantum-copy';
import { PqAddresses } from './PqAddresses';
import { PqMoneyIn } from './PqMoneyIn';
import { PqPasskeys } from './PqPasskeys';
import { keysBack, POST_QUANTUM_PATH, signingLink } from './signing-link';

// The trading panel reads the venue through the trade feature, which the route table must not load with this room.
const PqTrading = lazyRoom(() => import('./PqTrading').then((m) => ({ default: m.PqTrading })));
const PqWithdraw = lazyRoom(() => import('./PqWithdraw').then((m) => ({ default: m.PqWithdraw })));
const PqEvmSide = lazyRoom(() => import('./PqEvmSide').then((m) => ({ default: m.PqEvmSide })));

const VISIT_KEY = 'intafaced.post-quantum-visit';
type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type T = ReturnType<typeof postQuantumCopy.useCopy>['t'];

/** A service refusal in the room's own words. */
function refusalOf(failure: Pick<Failed, 'code' | 'reason'>, t: T): Refusal {
  const said = (title: string, body: string): Refusal => ({ variant: 'refused', title, body, reference: failure.code ?? failure.reason });
  switch (failure.code) {
    case 'protocol.pq_account_unset':
      return said(t('unsetTitle'), t('unsetBody'));
    case 'protocol.pq_account_no_wallet':
      return { ...said(t('noWalletTitle'), t('noWalletBody')), action: { label: t('noWalletAction'), href: '/wallet/embedded' } };
    case 'protocol.pq_account_no_backup':
      return said(t('noBackupTitle'), t('noBackupBody'));
    case 'protocol.pq_account_signature':
    case 'protocol.pq_account_expired':
      return said(t('signatureTitle'), t('signatureBody'));
    case 'protocol.pq_account_pending':
      return said(t('pendingTitle'), t('pendingBody'));
    default:
      return { ...said(t('otherTitle'), t('otherBody')), variant: 'unreachable' };
  }
}

/** Security's way in to the room. */
export function PostQuantumLink() {
  const { t } = postQuantumCopy.useCopy();
  return (
    <section aria-label={t('link')}>
      <a className="lt-link" href={POST_QUANTUM_PATH}>
        {t('link')}
      </a>
      <p className="lt-hint">{t('about2')}</p>
    </section>
  );
}

/**
 * /uc/safe/post-quantum (J-wallet-27 #1 to #8): what the account does, turning it on, its passkeys and removing one, moving
 * money into it, trading from it, its waited withdrawal addresses, and withdrawing to them. The passkeys and their post-quantum
 * keys are made on the separate signing page; it comes back with two public keys, the person's own wallet approves them, and
 * the chain says the account is theirs.
 */
export function PostQuantumRoom() {
  const { t } = postQuantumCopy.useCopy();
  const walletCopy = embeddedWalletCopy.useCopy();
  const { api, userId } = useSession();
  const pq = useMemo(() => createPostQuantumApi(api), [api]);
  const wallets = useMemo(() => createEmbeddedWalletApi(api), [api]);
  const status = useResource(
    (signal) => (userId ? pq.status(signal) : Promise.resolve({ ok: true as const, data: { available: false, account: null } })),
    `post-quantum:${userId ?? 'out'}`,
  );
  const [keys] = useState(() => keysBack(window.location.hash, sessionStorage.getItem(VISIT_KEY)));
  const [made, setMade] = useState<ProtocolPqAccount | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  /** Counts the withdrawals the venue reported, so the balance is read again after each. */
  const [moved, setMoved] = useState(0);
  const read = status.resource.status === 'ready' ? status.resource.data : null;
  const account = made ?? read?.account ?? null;
  /** On once the account exists, or once the stack offers it. */
  const on = account !== null || read?.available === true;

  async function start() {
    setRefusal(null);
    const wallet = await wallets.status();
    if (!wallet.ok) return setRefusal(refusalOf(wallet, t));
    const refuse = (code: string) => setRefusal(refusalOf({ reason: 'error', code }, t));
    if (!read?.available) return refuse('protocol.pq_account_unset');
    if (!wallet.data.wallet) return refuse('protocol.pq_account_no_wallet');
    const visit = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(VISIT_KEY, visit);
    leaveTo(signingLink(window.location.origin, visit));
  }

  async function finish() {
    if (!keys) return;
    const prepared = await pq.prepare(keys);
    if (!prepared.ok) return setRefusal(refusalOf(prepared, t));
    const wallet = await wallets.status();
    if (!wallet.ok) return setRefusal(refusalOf(wallet, t));
    const own = wallet.data.wallet;
    const client = embeddedWalletClient(wallet.data.provider, own);
    if (!own || !client) return setRefusal(refusalOf({ reason: 'error', code: 'protocol.pq_account_no_wallet' }, t));
    const signed = await client.signTypedData(own.providerWalletId, prepared.data.typedData);
    if (!signed.ok) return setRefusal(clientRefusal(signed.failure, wallet.data.provider, walletCopy.t));
    const result = await pq.turnOn({ ...keys, deadline: prepared.data.deadline, signature: signed.data.signature });
    if (!result.ok) return setRefusal(refusalOf(result, t));
    sessionStorage.removeItem(VISIT_KEY);
    setMade(result.data);
  }

  async function once(work: () => Promise<void>) {
    setBusy(true);
    setRefusal(null);
    await work().catch(() => setRefusal({ variant: 'unreachable', title: t('otherTitle'), body: t('otherBody') }));
    setBusy(false);
  }

  const state: RoomState = !userId
    ? {
        kind: 'refused',
        refusal: {
          variant: 'refused',
          title: t('signedOutTitle'),
          body: t('signedOutBody'),
          action: { label: t('signIn'), href: `/login?redirect=${encodeURIComponent(POST_QUANTUM_PATH)}` },
        },
      }
    : status.resource.status === 'loading'
      ? { kind: 'loading' }
      : status.resource.status === 'failed'
        ? {
            kind: 'refused',
            refusal: {
              variant: 'unreachable',
              title: t('readTitle'),
              body: t('readBody'),
              reference: status.resource.failure.code,
              action: { label: t('tryAgain'), href: POST_QUANTUM_PATH, onPress: status.reload },
            },
          }
        : { kind: 'ready', ...(refusal ? { partial: { missing: refusal } } : {}) };

  return (
    <FlowTemplate
      title={t('title')}
      description={t('description')}
      roomAction={
        <a className="lt-link" href="/uc/safe">
          {t('back')}
        </a>
      }
      state={state}
      step={
        <section data-panel="post-quantum">
          <p data-pq-status={on ? 'on' : 'off'}>
            {t('status')}: <Tag tone="neutral">{on ? t('on') : t('off')}</Tag>
          </p>
          <ul data-pq-about>
            <li>{t('about1')}</li>
            <li>{t('about2')}</li>
            {account ? null : <li>{t('about3')}</li>}
            <li>{t('about4')}</li>
          </ul>
          {account ? (
            <>
              <h2>{t('accountTitle')}</h2>
              <dl className="lt-kv">
                <div>
                  <dt>{t('address')}</dt>
                  <dd data-pq-address>{account.address}</dd>
                </div>
              </dl>
              <p>{t('test')}</p>
              {userId ? <PqPasskeys api={api} userId={userId} account={account} onAccount={setMade} onRefusal={setRefusal} /> : null}
              {userId ? <PqMoneyIn api={api} userId={userId} account={account} moved={moved} onRefusal={setRefusal} /> : null}
              {userId ? (
                <Suspense fallback={null}>
                  <PqTrading api={api} userId={userId} account={account} onRefusal={setRefusal} />
                </Suspense>
              ) : null}
              {userId ? <PqAddresses api={api} userId={userId} account={account} onRefusal={setRefusal} /> : null}
              {userId ? (
                <Suspense fallback={null}>
                  <PqWithdraw api={api} userId={userId} account={account} onRefusal={setRefusal} onMoved={() => setMoved((n) => n + 1)} />
                </Suspense>
              ) : null}
              {userId ? (
                <Suspense fallback={null}>
                  <PqEvmSide api={api} userId={userId} account={account} onRefusal={setRefusal} onMoved={() => setMoved((n) => n + 1)} />
                </Suspense>
              ) : null}
            </>
          ) : keys ? (
            <p role="status">{t('ready')}</p>
          ) : null}
        </section>
      }
      actions={
        account ? null : (
          <Button tone="primary" aria-busy={busy || undefined} disabled={busy} onClick={() => void once(keys ? finish : start)}>
            {keys ? (busy ? t('finishing') : t('finish')) : t('turnOn')}
          </Button>
        )
      }
      summary={
        <div>
          <h2>{t('summaryTitle')}</h2>
          <p>{t('summaryOwn')}</p>
          <p>{t('summaryKeys')}</p>
          <p>{t('summaryBackup')}</p>
        </div>
      }
    />
  );
}
