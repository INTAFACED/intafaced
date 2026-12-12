import { Suspense, useMemo, useState } from 'react';
import { Col, Grid, Icon, Mark, Panel, PFoot, PLine, Row, Rows, Skel, StatusWord, type IconName } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/lit/templates';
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
import { PressKey, RefusalPanel } from './pq-parts';
import { keysBack, POST_QUANTUM_PATH, signingLink } from './signing-link';

const PqTrading = lazyRoom(() => import('./PqTrading').then((m) => ({ default: m.PqTrading })));
const PqWithdraw = lazyRoom(() => import('./PqWithdraw').then((m) => ({ default: m.PqWithdraw })));
const PqEvmSide = lazyRoom(() => import('./PqEvmSide').then((m) => ({ default: m.PqEvmSide })));

const VISIT_KEY = 'intafaced.post-quantum-visit';
type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type T = ReturnType<typeof postQuantumCopy.useCopy>['t'];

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
  const [moved, setMoved] = useState(0);
  const read = status.resource.status === 'ready' ? status.resource.data : null;
  const account = made ?? read?.account ?? null;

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

  const stop: Refusal | null = !userId
    ? {
        variant: 'refused',
        title: t('signedOutTitle'),
        body: t('signedOutBody'),
        action: { label: t('signIn'), href: `/login?redirect=${encodeURIComponent(POST_QUANTUM_PATH)}` },
      }
    : status.resource.status === 'failed'
      ? {
          variant: 'unreachable',
          title: t('readTitle'),
          body: t('readBody'),
          reference: status.resource.failure.code,
          action: { label: t('tryAgain'), href: POST_QUANTUM_PATH, onPress: status.reload },
        }
      : null;
  const ready = stop === null && status.resource.status === 'ready';
  const part = (
    <Panel label={t('title')}>
      <Skel rows={2} label={t('reading')} />
    </Panel>
  );
  const word = (
    <span data-pq-status={account ? 'on' : 'off'}>
      <StatusWord tone={account ? 'done' : 'plain'}>
        {t('status')}: {account ? t('on') : t('off')}
      </StatusWord>
    </span>
  );
  const about: [IconName, string][] = [
    ['trade', t('about1')],
    ['finger', t('about2')],
    ...(account ? [] : ([['lock', t('about3')]] satisfies [IconName, string][])),
    ['shield', t('about4')],
  ];
  const aboutRows = (
    <ul className="app-rows" data-pq-about>
      {about.map(([icon, words]) => (
        <li key={icon}>
          <Row lead={<Icon name={icon} small />} name={words} />
        </li>
      ))}
    </ul>
  );
  const whose = (
    <Panel title={t('summaryTitle')}>
      <PLine>{t('summaryOwn')}</PLine>
      <PLine>{t('summaryKeys')}</PLine>
      <PLine>{t('summaryBackup')}</PLine>
    </Panel>
  );

  return (
    <div data-room="post-quantum" data-system="app" className="app-shell app-scope">
      <div data-panel={ready ? 'post-quantum' : undefined}>
        <Grid>
          <header className="app-c12 app-pagehead">
            <h1 className="app-title">{t('title')}</h1>
            <p className="app-label app-t2">{t('description')}</p>
            <div>
              <a className="app-link" href="/uc/safe">
                <Icon name="back" small />
                {t('back')}
              </a>
            </div>
          </header>
          {stop ? <RefusalPanel refusal={stop} /> : null}
          {ready && refusal ? <RefusalPanel refusal={refusal} /> : null}
          {stop === null && !ready ? (
            <Col span={12}>
              <Panel label={t('title')}>
                <Skel rows={4} label={t('reading')} />
              </Panel>
            </Col>
          ) : null}
          {ready && userId && account ? (
            <>
              <Col span={7} stack="col">
                <PqMoneyIn api={api} userId={userId} account={account} moved={moved} word={word} onRefusal={setRefusal} />
                <Suspense fallback={part}>
                  <PqWithdraw api={api} userId={userId} account={account} onRefusal={setRefusal} onMoved={() => setMoved((n) => n + 1)} />
                </Suspense>
                <Suspense fallback={part}>
                  <PqEvmSide api={api} userId={userId} account={account} onRefusal={setRefusal} onMoved={() => setMoved((n) => n + 1)} />
                </Suspense>
              </Col>
              <Col span={5} stack="col">
                <PqPasskeys api={api} userId={userId} account={account} onAccount={setMade} onRefusal={setRefusal} />
                <PqAddresses api={api} userId={userId} account={account} onRefusal={setRefusal} />
                <Suspense fallback={part}>
                  <PqTrading api={api} userId={userId} account={account} onRefusal={setRefusal} />
                </Suspense>
                <Panel title={t('whatItDoes')}>{aboutRows}</Panel>
                {whose}
              </Col>
            </>
          ) : null}
          {ready && !account ? (
            <>
              <Col span={7} stack="col">
                <Panel title={t('whatItDoes')} action={word}>
                  {aboutRows}
                  <PFoot col>
                    {keys ? (
                      <p role="status" className="app-label">
                        {t('ready')}
                      </p>
                    ) : null}
                    <PressKey lime off={busy} busy={busy} onPress={() => void once(keys ? finish : start)}>
                      {keys ? (busy ? t('finishing') : t('finish')) : t('turnOn')}
                    </PressKey>
                    {keys ? null : (
                      <span className="app-label">
                        {t('opensSigning', { host: new URL(signingLink(window.location.origin, '')).host })}
                      </span>
                    )}
                  </PFoot>
                </Panel>
                <Panel title={t('coversTitle')}>
                  <Rows>
                    <li>
                      <Row lead={<Icon name="shield" small />} name={t('coversOut')} sub={t('coversOutSub')} />
                    </li>
                    <li>
                      <Row lead={<Icon name="eye" small />} name={t('coversNot')} sub={t('coversNotSub')} />
                    </li>
                  </Rows>
                </Panel>
              </Col>
              <Col span={5} stack="col">
                <Panel title={t('howTitle')}>
                  <Rows>
                    {([1, 2, 3] as const).map((n) => (
                      <li key={n}>
                        <Row lead={<Mark n={n} />} name={t(`how${n}`)} sub={t(`how${n}Sub`)} />
                      </li>
                    ))}
                  </Rows>
                </Panel>
                {whose}
              </Col>
            </>
          ) : null}
        </Grid>
      </div>
    </div>
  );
}
