import { Suspense, useMemo, useState } from 'react';
import '@intafaced/ui/app/rooms/security.css';
import {
  Col,
  Grid,
  Icon,
  Mark,
  Pairs,
  Panel,
  PFoot,
  PLine,
  Row,
  Rows,
  Sheet,
  Skel,
  StatusWord,
  StudioHero,
  Workspace,
  useAppProduct,
  type IconName,
  type Pair,
} from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/app';
import type { ProtocolPqAccount, ProtocolPqWithdrawalAddresses } from '@intafaced/contracts/protocol-pq-account';
import { num, UNKNOWN } from '../../../data';
import { dec, str, sub } from '../../../data/decimal';
import { leaveTo } from '../../../app/location';
import type { ApiResult } from '../../../shared/api';
import { lazyRoom } from '../../../shared/lazy-room';
import { useResource, type Resource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createEmbeddedWalletApi } from '../embedded-wallet/embedded-wallet-api';
import { clientRefusal } from '../embedded-wallet/use-embedded-wallet';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import { embeddedWalletClient } from '../embedded-wallet/provider-client';
import { createPostQuantumApi } from './post-quantum-api';
import { postQuantumCopy, waitText } from './post-quantum-copy';
import { PqActivity } from './PqActivity';
import { signedBack } from './pq-approval';
import { readEvmTrip } from './pq-evm-trip';
import { readTrip } from './pq-trading-key';
import { readWithdrawTrip } from './pq-withdraw-trip';
import { PqAddresses } from './PqAddresses';
import { PqMoneyIn } from './PqMoneyIn';
import { PqPasskeys } from './PqPasskeys';
import { PressKey, RefusalPanel, RefusalWords, Unread } from './pq-parts';
import { keysBack, POST_QUANTUM_PATH, signingHost, signingLink } from './signing-link';

const PqTrading = lazyRoom(() => import('./PqTrading').then((m) => ({ default: m.PqTrading })));
const PqWithdraw = lazyRoom(() => import('./PqWithdraw').then((m) => ({ default: m.PqWithdraw })));
const PqEvmSide = lazyRoom(() => import('./PqEvmSide').then((m) => ({ default: m.PqEvmSide })));

const VISIT_KEY = 'intafaced.post-quantum-visit';

type SheetName = 'move-in' | 'withdraw' | 'evm' | 'trading' | 'add-address' | 'about';
type Limits = { resource: Resource<ProtocolPqWithdrawalAddresses | null>; reload: () => void };

function sheetBack(hash: string): SheetName | null {
  const back = (trip: { visit: string } | null) => trip !== null && signedBack(hash, trip.visit) !== null;
  if (back(readWithdrawTrip())) return 'withdraw';
  if (back(readEvmTrip())) return 'evm';
  if (back(readTrip())) return 'trading';
  return null;
}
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

export function PostQuantumRoom() {
  const { t } = postQuantumCopy.useCopy();
  const walletCopy = embeddedWalletCopy.useCopy();
  const { api, userId } = useSession();
  const desktop = useAppProduct() === 'desktop';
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
  const [sheet, setSheet] = useState<SheetName | null>(() => sheetBack(window.location.hash));
  const movedOnce = () => setMoved((n) => n + 1);
  const open = (name: SheetName) => {
    setRefusal(null);
    setSheet(name);
  };
  const read = status.resource.status === 'ready' ? status.resource.data : null;
  const account = made ?? read?.account ?? null;
  const owner = account?.address.toLowerCase() ?? null;
  const limits = useResource(
    (signal) => (owner ? pq.withdrawalAddresses(signal) : Promise.resolve({ ok: true as const, data: null })),
    `pq-limits:${owner ?? 'off'}:${moved}`,
  );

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
    <>
      <h3 className="app-head">{t('summaryTitle')}</h3>
      {account ? aboutRows : null}
      <PLine>{t('summaryOwn')}</PLine>
      <PLine>{t('summaryKeys')}</PLine>
      <PLine>{t('summaryBackup')}</PLine>
    </>
  );
  const close = () => setSheet(null);
  const inSheet = refusal && sheet !== null ? <RefusalWords refusal={refusal} /> : null;
  const aboutSheet =
    sheet === 'about' ? (
      <Sheet title={t('summaryTitle')} onClose={close} test={false}>
        <PLine>{t('summaryOwn')}</PLine>
        <PLine>{t('summaryKeys')}</PLine>
        <PLine>{t('summaryBackup')}</PLine>
      </Sheet>
    ) : null;

  const onMain = (user: string, pqAccount: ProtocolPqAccount) => (
    <>
      <PqMoneyIn
        api={api}
        userId={user}
        account={pqAccount}
        moved={moved}
        word={word}
        limits={limits.resource.status === 'ready' ? limits.resource.data : null}
        sheetRefusal={inSheet}
        moving={sheet === 'move-in'}
        onMoveIn={() => open('move-in')}
        onClose={close}
        onWithdraw={() => open('withdraw')}
        onRefusal={setRefusal}
        onMoved={movedOnce}
      />
      <PqActivity api={api} userId={user} account={pqAccount} moved={moved} beside={desktop ? <PqOutToday limits={limits} /> : undefined} />
    </>
  );
  const onSide = (user: string, pqAccount: ProtocolPqAccount) => (
    <>
      <PqPasskeys
        api={api}
        userId={user}
        account={pqAccount}
        details={whose}
        sheetRefusal={inSheet}
        onAccount={setMade}
        onRefusal={setRefusal}
      />
      <PqAddresses
        api={api}
        userId={user}
        account={pqAccount}
        list={limits}
        sheetRefusal={inSheet}
        adding={sheet === 'add-address'}
        onAdd={() => open('add-address')}
        onClose={close}
        onChanged={movedOnce}
        onRefusal={setRefusal}
      />
      <PqRules limits={limits} />
    </>
  );
  const onSheets = (user: string, pqAccount: ProtocolPqAccount) => (
    <>
      {sheet === 'withdraw' ? (
        <Suspense fallback={part}>
          <PqWithdraw
            api={api}
            userId={user}
            account={pqAccount}
            sheetRefusal={inSheet}
            onClose={close}
            onEvm={() => open('evm')}
            onTrading={() => open('trading')}
            onRefusal={setRefusal}
            onMoved={movedOnce}
          />
        </Suspense>
      ) : null}
      {sheet === 'evm' ? (
        <Suspense fallback={part}>
          <PqEvmSide
            api={api}
            userId={user}
            account={pqAccount}
            sheetRefusal={inSheet}
            onClose={close}
            onRefusal={setRefusal}
            onMoved={movedOnce}
          />
        </Suspense>
      ) : null}
      {sheet === 'trading' ? (
        <Suspense fallback={part}>
          <PqTrading api={api} userId={user} account={pqAccount} sheetRefusal={inSheet} onClose={close} onRefusal={setRefusal} />
        </Suspense>
      ) : null}
      {aboutSheet}
    </>
  );
  const offMain = (
    <>
      <Panel title={t('title')} action={word}>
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
          {keys ? null : <span className="app-label">{t('opensSigning', { host: signingHost(window.location.origin) })}</span>}
        </PFoot>
      </Panel>
      <Panel title={t('coversTitle')}>
        <Rows>
          {(
            [
              ['shield', 'coversOut', 'coversOutSub'],
              ['eye', 'coversNot', 'coversNotSub'],
              ['finger', 'coversSigns', 'coversSignsSub'],
              ['key', 'coversOld', 'coversOldSub'],
            ] as const
          ).map(([icon, name, sub]) => (
            <li key={name}>
              <Row lead={<Icon name={icon} small />} name={t(name)} sub={t(sub)} />
            </li>
          ))}
        </Rows>
      </Panel>
    </>
  );
  const offSide = (
    <>
      <Panel title={t('yourPasskeys')}>
        <Rows>
          {(
            [
              ['main', 'thisDevice'],
              ['backup', 'backupDevice'],
            ] as const
          ).map(([which, sub]) => (
            <li key={which}>
              <Row
                lead={<Icon name="finger" small />}
                name={t(which)}
                sub={t(sub)}
                value={<StatusWord tone="plain">{t('notAdded')}</StatusWord>}
                label={t(which)}
                onPress={() => open('about')}
              />
            </li>
          ))}
        </Rows>
        <PLine top>{t('passkeysAbout')}</PLine>
      </Panel>
      <Panel title={t('howTitle')}>
        <Rows>
          {([1, 2, 3] as const).map((n) => (
            <li key={n}>
              <Row lead={<Mark n={n} />} name={t(`how${n}`)} sub={t(`how${n}Sub`)} />
            </li>
          ))}
        </Rows>
      </Panel>
    </>
  );

  if (desktop) {
    const on = ready && userId && account ? { user: userId, pqAccount: account } : null;
    const off = ready && !account;
    return (
      <div data-room="post-quantum" data-system="app" className="app-shell app-scope pq-room">
        <div data-panel={ready ? 'post-quantum' : undefined}>
          <Workspace
            testId="post-quantum-desk"
            side={on ? onSide(on.user, on.pqAccount) : off ? offSide : undefined}
            sideLabel={t('sideLabel')}
          >
            <section className="ws-pane ak-head" aria-labelledby="post-quantum-title">
              <header className="ws-head">
                <h1 className="app-title" id="post-quantum-title">
                  {t('title')}
                </h1>
                <span className="ws-sub">{t('description')}</span>
              </header>
            </section>
            {stop ? <RefusalPanel refusal={stop} /> : null}
            {ready && refusal && sheet === null ? <RefusalPanel refusal={refusal} /> : null}
            {stop === null && !ready ? (
              <Panel label={t('title')}>
                <Skel rows={4} label={t('reading')} />
              </Panel>
            ) : null}
            {on ? onMain(on.user, on.pqAccount) : null}
            {off ? offMain : null}
          </Workspace>
          {on ? onSheets(on.user, on.pqAccount) : null}
          {off ? aboutSheet : null}
        </div>
      </div>
    );
  }
  return (
    <div data-room="post-quantum" data-system="app" className="app-shell app-scope">
      <div data-panel={ready ? 'post-quantum' : undefined}>
        <Grid>
          <Col span={12}>
            <StudioHero
              art="vault-monolith"
              title={t('title')}
              sub={t('description')}
              status={ready ? `${t('status')}: ${account ? t('on') : t('off')}` : undefined}
              statusTone={account ? 'done' : 'plain'}
            />
          </Col>
          {stop ? <RefusalPanel refusal={stop} /> : null}
          {ready && refusal && sheet === null ? <RefusalPanel refusal={refusal} /> : null}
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
                {onMain(userId, account)}
              </Col>
              <Col span={5} stack="col">
                {onSide(userId, account)}
              </Col>
              {onSheets(userId, account)}
            </>
          ) : null}
          {ready && !account ? (
            <>
              <Col span={7} stack="col">
                {offMain}
              </Col>
              <Col span={5} stack="col">
                {offSide}
              </Col>
              {aboutSheet}
            </>
          ) : null}
        </Grid>
      </div>
    </div>
  );
}

function PqOutToday({ limits }: { limits: Limits }) {
  const { t } = postQuantumCopy.useCopy();
  const read = limits.resource.status === 'ready' ? limits.resource.data : null;
  const limit = dec(read?.dayLimit);
  const left = dec(read?.leftToday);
  const used = limit === null || left === null ? null : str(sub(limit, left));
  const nowSeconds = Math.floor(Date.now() / 1000);
  const ready = read ? read.addresses.filter((a) => Number(a.usableAt) <= nowSeconds).length : null;
  const usdc = (value: string | null | undefined) => (value === null || value === undefined ? UNKNOWN : `${num.cents(value)} USDC`);
  const items: Pair[] = [
    { key: 'limit', label: t('outLimit'), value: usdc(read?.dayLimit) },
    { key: 'used', label: t('outUsed'), value: usdc(used) },
    { key: 'left', label: t('outLeft'), value: <span data-pq-out-left>{usdc(read?.leftToday)}</span>, kind: 'total' },
    {
      key: 'ready',
      label: t('outReady'),
      value: read && ready !== null ? t('outReadyOf', { ready: num.count(ready), all: num.count(read.addresses.length) }) : UNKNOWN,
    },
    { key: 'wait', label: t('outWait'), value: read ? waitText(read.delaySeconds, t) : UNKNOWN },
    { key: 'evm', label: t('outEvm'), value: usdc(read?.evmBalance) },
  ];
  return (
    <Panel title={t('outTitle')} testId="pq-out-today">
      {limits.resource.status === 'loading' ? <Skel rows={3} label={t('reading')} /> : <Pairs items={items} label={t('outTitle')} />}
    </Panel>
  );
}

function PqRules({ limits }: { limits: Limits }) {
  const { t } = postQuantumCopy.useCopy();
  const read = limits.resource.status === 'ready' ? limits.resource.data : null;
  return (
    <div data-pq-rules>
      <Panel title={t('rulesTitle')}>
        {limits.resource.status === 'failed' ? <Unread name={t('limitUnread')} onRetry={limits.reload} /> : null}
        {limits.resource.status === 'loading' ? <Skel rows={2} label={t('reading')} /> : null}
        {read ? (
          <Rows>
            <li>
              <Row size="one" lead={<Icon name="wallet" small />} name={t('ruleWaited')} />
            </li>
            <li>
              <Row size="one" lead={<Icon name="clock" small />} name={t('ruleWait', { wait: waitText(read.delaySeconds, t) })} />
            </li>
            <li>
              <Row
                size="one"
                lead={<Icon name="withdraw" small />}
                name={t('ruleDay', { limit: num.cents(read.dayLimit) })}
                value={<span data-pq-rule-left>{t('ruleLeft', { left: num.cents(read.leftToday) })}</span>}
              />
            </li>
            <li>
              <Row size="one" lead={<Icon name="finger" small />} name={t('ruleSigned')} />
            </li>
          </Rows>
        ) : null}
      </Panel>
    </div>
  );
}
