import { useMemo, useState, type ReactNode } from 'react';
import type { ProtocolPortfolio } from '@intafaced/contracts/protocol-portfolio';
import { localeDateTime } from '@intafaced/i18n/display';
import {
  ChipGroup,
  Coin,
  Door,
  EmptyPreview,
  Fail,
  Icon,
  Key,
  Lines,
  MetalCard,
  Note,
  Panel,
  PanelKeys,
  PanelLink,
  PFig,
  PFoot,
  PLine,
  QrBox,
  QuickActions,
  type QuickAction,
  Row,
  Rows,
  Skel,
  StatusWord,
  Tag,
  Tags,
  TextField,
  type IconName,
} from '@intafaced/ui/app';
import { encodeQr } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../app/location';
import { usePartnerWithdrawable } from '../../money';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { networkLabel } from '../blockers';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import { createTradingSessionApi } from '../embedded-wallet/trading-session';
import { useEmbeddedWalletStatus } from '../embedded-wallet/use-embedded-wallet-address';
import { createExplorerApi } from '../explorer/explorer-api';
import { createPostQuantumApi } from '../post-quantum/post-quantum-api';
import { WALLET_SECTIONS, type WalletSection, walletSections } from '../routes';
import { activityRows } from './ActivityPanel';
import type { walletCopy } from './copy';
import { APP_CHAIN_ID, shortAddress } from './eip1193';
import type { usePortfolio } from './PortfolioPanel';
import { tokenAmount } from './portfolio-format';
import { receivePayload } from './transfer';
import { transfersCopy } from './transfers-copy';
import type { WalletAddress } from './use-wallet-address';
import { useWallet } from './WalletProvider';

type WalletT = ReturnType<typeof walletCopy.forLocale>['t'];
type Wallet = ReturnType<typeof useWallet>;
type Portfolio = ReturnType<typeof usePortfolio>;

const SECTIONS = walletSections();
const has = (id: WalletSection) => SECTIONS.includes(id);
const RECEIVE_ID = 'wallet-receive';
const lead = (name: IconName) => <Icon name={name} />;
const when = (iso: string, locale: string) => localeDateTime(new Date(iso), { dateStyle: 'medium', timeStyle: 'short' }, locale);
const clock = (iso: string, locale: string) => localeDateTime(new Date(iso), { timeStyle: 'short' }, locale);

export function WalletSections({ t }: { t: WalletT }) {
  return (
    <ChipGroup
      scroll
      label={t('sections')}
      options={SECTIONS.map((id) => ({ id, label: t(`section_${id}`) }))}
      chosen="overview"
      onChoose={(next) => navigate(WALLET_SECTIONS[next])}
    />
  );
}

function BrowserConnect({ wallet, t }: { wallet: Wallet; t: WalletT }) {
  if (wallet.wallets.length === 0) return <p className="app-pline">{t('connectNone')}</p>;
  return (
    <PanelKeys>
      {wallet.wallets.map((entry) => (
        <Key key={entry.info.uuid} variant="line" disabled={wallet.status === 'connecting'} onClick={() => void wallet.connect(entry)}>
          {t('connectButton', { name: entry.info.name })}
        </Key>
      ))}
    </PanelKeys>
  );
}

function Problem({ wallet }: { wallet: Wallet }) {
  if (!wallet.problem) return null;
  return (
    <p className="app-pline" role="status" data-wallet-problem>
      {wallet.problem}
    </p>
  );
}

export function WalletChoice({ wallet, t }: { wallet: Wallet; t: WalletT }) {
  const { t: te } = embeddedWalletCopy.useCopy();
  return (
    <div className="app-walletchoice">
      <Panel label={te('walletTitle')}>
        <Note
          center
          disc="money"
          name={te('walletTitle')}
          sub={te('cardBody')}
          keys={
            <>
              <Tags>
                <Tag>{te('cardNoSeed')}</Tag>
              </Tags>
              <Key variant="lime" href={WALLET_SECTIONS.embedded}>
                {te('create')}
              </Key>
              <BrowserConnect wallet={wallet} t={t} />
              <Door href={WALLET_SECTIONS.embedded}>{t('embeddedOpen')}</Door>
            </>
          }
        />
        <Problem wallet={wallet} />
      </Panel>
    </div>
  );
}

export function WalletPreview({ t }: { t: WalletT }) {
  const rows = (
    <Rows>
      {(['USDC', 'ETH'] as const).map((symbol) => (
        <li key={symbol}>
          <Row lead={<Coin>{symbol.slice(0, 1)}</Coin>} name={symbol} sub={symbol === 'ETH' ? t('ethSub') : t('tokenSub')} value="—" />
        </li>
      ))}
    </Rows>
  );
  return (
    <Panel title={t('inWalletTitle')} label={t('inWalletTitle')}>
      <EmptyPreview preview={rows} words={t('inWalletGhost')} />
    </Panel>
  );
}

export function HowKept({ t }: { t: WalletT }) {
  const rows: [IconName, string, string][] = [
    ['key', t('keptPasskey'), t('keptPasskeyNote')],
    ['lock', t('keptFreeze'), t('keptFreezeNote')],
    ['shield', t('keptBackup'), t('keptBackupNote')],
  ];
  return (
    <Panel title={t('keptTitle')} label={t('keptTitle')}>
      <Rows label={t('keptTitle')}>
        {rows.map(([icon, name, sub]) => (
          <li key={name}>
            <Row lead={lead(icon)} name={name} sub={sub} />
          </li>
        ))}
      </Rows>
    </Panel>
  );
}

function useChainEth(address: string) {
  const transport = useApi();
  const explorer = useMemo(() => createExplorerApi(transport), [transport]);
  return useResource((signal) => explorer.addressSummary(APP_CHAIN_ID, address, signal), `wallet-home:eth:${address.toLowerCase()}`)
    .resource;
}

export function WalletCard({ view, portfolio, t }: { view: WalletAddress; portfolio: Portfolio; t: WalletT }) {
  const address = view.address ?? '';
  const network = networkLabel(APP_CHAIN_ID);
  const eth = useChainEth(address);
  const label = (
    <>
      {t('homeTitle')} <Tag>{view.source === 'made' ? t('cardPasskey') : t('cardBrowser')}</Tag>
    </>
  );
  if (!view.readable)
    return (
      <Panel title={t('homeTitle')}>
        <Note name={t('networkWrong', { name: network.name })} />
      </Panel>
    );
  if (!portfolio.data)
    return (
      <Panel title={t('homeTitle')}>
        {portfolio.failure ? <Note name={t('inWalletUnread')} /> : <Skel rows={1} label={t('homeTitle')} />}
      </Panel>
    );
  return (
    <div className="app-walletcard">
      <MetalCard
        label={label}
        corner={<span className="app-metal__addr app-mono">{shortAddress(address)}</span>}
        value={portfolio.data.totalUsd}
        currency="USD"
        foot={
          <>
            {eth.status === 'ready' && eth.data.balance !== null && (
              <span>
                ETH <span className="app-num app-t1">{tokenAmount(eth.data.balance, 18)}</span>
              </span>
            )}
            <span>{network.name}</span>
          </>
        }
      />
    </div>
  );
}

const scrollToReceive = () => document.getElementById(RECEIVE_ID)?.scrollIntoView({ block: 'center' });

function Actions({ t }: { t: WalletT }) {
  type Id = 'deposit' | 'withdraw' | 'send' | 'pay';
  const actions: QuickAction<Id>[] = [
    { id: 'deposit', icon: 'deposit', label: t('act_deposit'), onPress: scrollToReceive },
    ...(has('venue')
      ? [
          {
            id: 'withdraw' as const,
            icon: 'withdraw' as const,
            label: t('act_withdraw'),
            onPress: () => navigate(`${WALLET_SECTIONS.venue}#withdraw`),
          },
        ]
      : []),
    ...(has('send')
      ? [
          {
            id: 'send' as const,
            icon: 'send' as const,
            label: t('act_send'),
            accessibleName: t('act_sendName'),
            onPress: () => navigate(WALLET_SECTIONS.send),
          },
        ]
      : []),
    { id: 'pay', icon: 'pay', label: t('act_pay'), onPress: () => navigate('/home') },
  ];
  return <QuickActions bare actions={actions} lime="deposit" label={t('inWalletTitle')} />;
}

function holdingRow(h: ProtocolPortfolio['holdings'][number]) {
  return (
    <li key={h.token}>
      <Row
        lead={<Coin>{h.symbol.slice(0, 1)}</Coin>}
        name={h.symbol}
        sub={h.name}
        value={tokenAmount(h.balance, h.decimals)}
        note={h.symbol}
        href={`/wallet/tokens/${h.token.toLowerCase()}`}
        masked
      />
    </li>
  );
}

export function InYourWallet({ address, portfolio, t, locale }: { address: string; portfolio: Portfolio; t: WalletT; locale: string }) {
  const eth = useChainEth(address);
  const data = portfolio.data;
  return (
    <Panel
      title={t('inWalletTitle')}
      label={t('inWalletTitle')}
      count={data ? t('inWalletRead', { time: clock(data.asOf, locale) }) : undefined}
    >
      <Actions t={t} />
      {!data ? (
        portfolio.failure ? (
          <Fail
            name={t('inWalletUnread')}
            action={
              <Key variant="quiet" onClick={portfolio.reload}>
                {t('retry')}
              </Key>
            }
          />
        ) : (
          <Skel rows={2} label={t('inWalletTitle')} />
        )
      ) : (
        <Rows label={t('inWalletTitle')}>
          {data.holdings.map(holdingRow)}
          <li>
            <Row
              lead={<Coin>E</Coin>}
              name="ETH"
              sub={t('ethSub')}
              value={eth.status === 'ready' && eth.data.balance !== null ? tokenAmount(eth.data.balance, 18) : undefined}
              note={eth.status === 'failed' || (eth.status === 'ready' && eth.data.balance === null) ? t('chainUnread') : 'ETH'}
              masked
            />
          </li>
        </Rows>
      )}
      {data && data.holdings.length === 0 && <PLine ruled>{t('inWalletEmpty')}</PLine>}
    </Panel>
  );
}

export function ReceivePanel({ address, t }: { address: string; t: WalletT }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const network = networkLabel(APP_CHAIN_ID).name;
  const copy = () => {
    if (!navigator.clipboard) return setCopied('failed');
    navigator.clipboard.writeText(address).then(
      () => setCopied('copied'),
      () => setCopied('failed'),
    );
  };
  const key = (
    <Key variant="line" onClick={copy}>
      {t('receiveCopy')}
    </Key>
  );
  return (
    <div id={RECEIVE_ID}>
      <Panel title={t('receiveTitle')} label={t('receiveTitle')} action={<Tag test>{network}</Tag>}>
        <AddressCode value={receivePayload(address)} label={t('receiveCode')} failed={t('qrFailed')}>
          {(code) => <QrBox code={code} address={address} label={t('receiveAddress')} keys={key} />}
        </AddressCode>
        {copied !== 'idle' && (
          <p className="app-pline" role="status">
            {copied === 'copied' ? t('receiveCopied') : t('receiveCopyFailed')}
          </p>
        )}
        <p className="app-pline" role="note">
          {t('receiveWarning', { network })}
        </p>
      </Panel>
    </div>
  );
}

function AddressCode({
  value,
  label,
  failed,
  children,
}: {
  value: string;
  label: string;
  failed: string;
  children: (code: ReactNode) => ReactNode;
}) {
  const modules = useMemo(() => {
    try {
      return encodeQr(value, 'M');
    } catch {
      return null;
    }
  }, [value]);
  if (!modules) return <Note name={failed} />;
  const size = modules.length;
  return children(
    <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={label} data-value={value}>
      {modules.flatMap((row, y) => row.map((on, x) => (on ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} /> : null)))}
    </svg>,
  );
}

function usePqStatus() {
  const transport = useApi();
  const pq = useMemo(() => createPostQuantumApi(transport), [transport]);
  return useResource((signal) => pq.status(signal), 'wallet-home:pq').resource;
}

export function ProtectionPanel({ view, t }: { view: WalletAddress; t: WalletT }) {
  const pq = usePqStatus();
  const status = useEmbeddedWalletStatus().resource;
  const provider = status.status === 'ready' ? status.data?.provider?.displayName : undefined;
  const made = view.source === 'made';
  const pqWord =
    pq.status === 'loading' ? null : pq.status === 'failed' ? (
      <span className="app-label app-t2">{t('pqUnread')}</span>
    ) : !pq.data.available ? (
      <span className="app-label app-t2">{t('pqNotOffered')}</span>
    ) : pq.data.account ? (
      <StatusWord tone="done">{t('pqOn')}</StatusWord>
    ) : (
      <StatusWord>{t('pqOff')}</StatusWord>
    );
  return (
    <Panel title={t('protectionTitle')} label={t('protectionTitle')} action={<PanelLink href="/uc/safe">{t('securityLink')}</PanelLink>}>
      <Rows label={t('protectionTitle')}>
        {made && (
          <li>
            <Row
              size="one"
              lead={lead('shield')}
              name={t('backupTitle')}
              trailing={<span className="app-label app-t2">{t('backupNote')}</span>}
              href={WALLET_SECTIONS.embedded}
              chevron
            />
          </li>
        )}
        <li data-pq-entry>
          <Row size="one" lead={lead('lock')} name={t('pqTitle')} trailing={pqWord ?? undefined} href="/uc/safe/post-quantum" chevron />
        </li>
        <li>
          <Row
            size="one"
            lead={lead('key')}
            name={t('passkeyTitle')}
            trailing={<span className="app-label app-t2">{made && provider ? t('passkeyKept', { provider }) : t('passkeyNone')}</span>}
            href={WALLET_SECTIONS.embedded}
            chevron
          />
        </li>
        <li>
          <Row lead={lead('freeze')} name={t('freezeTitle')} sub={t('freezeNote')} href="/uc/safe" chevron />
        </li>
      </Rows>
      <PFoot bare>
        <Door href={WALLET_SECTIONS.embedded}>{t('embeddedOpen')}</Door>
      </PFoot>
    </Panel>
  );
}

export function SpendingPanel({ t }: { t: WalletT }) {
  const partner = usePartnerWithdrawable();
  const add = (
    <li>
      <Row
        size="one"
        lead={lead('bank')}
        name={t('spendAdd')}
        trailing={<span className="app-label app-t2">{t('spendAddNote')}</span>}
        href="/money"
        chevron
      />
    </li>
  );
  const usdc = partner.state === 'read' ? partner.rows.find((r) => r.asset.toUpperCase().startsWith('USD')) : undefined;
  return (
    <Panel
      title={t('spendTitle')}
      label={t('spendTitle')}
      count={partner.state === 'read' ? t('spendPartner', { partner: partner.label }) : undefined}
      action={<PanelLink href="/money">{t('spendTitle')}</PanelLink>}
    >
      {partner.state === 'reading' ? (
        <Skel rows={1} label={t('spendTitle')} />
      ) : partner.state === 'unread' ? (
        <Note name={t('spendUnread')} />
      ) : partner.state === 'none' ? (
        <PLine>{t('spendNone')}</PLine>
      ) : (
        usdc?.amount != null && (
          <PFig>
            <span className="app-num">
              {usdc.amount} <span className="app-label app-t2">{usdc.asset}</span>
            </span>
          </PFig>
        )
      )}
      <Rows label={t('spendTitle')}>
        {partner.state === 'read' && (
          <li>
            <Row
              size="one"
              lead={lead('pay')}
              name={t('spendPay')}
              trailing={<span className="app-label app-t2">{t('spendPayNote')}</span>}
              href="/home"
              chevron
            />
          </li>
        )}
        {add}
      </Rows>
    </Panel>
  );
}

function useTradingSession(address: string) {
  const transport = useApi();
  const venue = useMemo(() => createTradingSessionApi(transport), [transport]);
  const door = useResource((signal) => venue.door(signal), 'wallet-home:venue-door').resource;
  const session = useResource((signal) => venue.session(address, signal), `wallet-home:venue-session:${address.toLowerCase()}`).resource;
  return { door, session };
}

export function ConnectedPanel({ wallet, address, t, locale }: { wallet: Wallet; address: string; t: WalletT; locale: string }) {
  const { door, session } = useTradingSession(address);
  const browser = wallet.status === 'connected' && wallet.address && wallet.connected ? wallet : null;
  const current = session.status === 'ready' ? session.data.current : null;
  const live = current?.state === 'live';
  const until = live ? (current.validUntil ? t('connUntil', { time: when(current.validUntil, locale) }) : t('connNoEnd')) : undefined;
  const venueName = door.status === 'ready' && door.data.enabled && door.data.available ? door.data.venue.displayName : null;
  const end = (word: ReactNode, note?: ReactNode) => (
    <span className="app-row__end">
      {word}
      {note !== undefined && <span className="app-row__note">{note}</span>}
    </span>
  );
  return (
    <Panel title={t('connTitle')} label={t('connTitle')}>
      <Rows label={t('connTitle')}>
        <li>
          {door.status === 'ready' && !venueName ? (
            <Row lead={lead('trade')} name={t('connVenue')} sub={t('connVenueOff')} />
          ) : (
            <Row
              lead={lead('trade')}
              name={t('connVenue')}
              sub={venueName ? t('connVenueSub', { venue: venueName }) : undefined}
              trailing={
                session.status === 'failed'
                  ? end(<span className="app-label app-t2">{t('connUnread')}</span>)
                  : session.status === 'ready'
                    ? end(live ? <StatusWord tone="done">{t('connConnected')}</StatusWord> : <StatusWord>{t('connNot')}</StatusWord>, until)
                    : undefined
              }
              href={has('venue') ? WALLET_SECTIONS.venue : undefined}
              chevron={has('venue')}
            />
          )}
        </li>
        {live && (
          <li>
            <Row
              lead={lead('desk')}
              name={t('connDesk')}
              sub={t('connDeskSub')}
              trailing={end(<StatusWord tone="done">{t('connAllowed')}</StatusWord>, until)}
            />
          </li>
        )}
        {browser && (
          <li>
            <Row
              lead={lead('plug')}
              name={browser.connected?.info.name ?? t('cardBrowser')}
              sub={<span className="app-mono">{shortAddress(browser.address ?? '')}</span>}
              trailing={end(<StatusWord tone="done">{t('connConnected')}</StatusWord>)}
            />
          </li>
        )}
      </Rows>
      {browser ? (
        <BrowserLines wallet={browser} t={t} />
      ) : (
        <PFoot col>
          <span className="app-label app-t2">{t('connOwn')}</span>
          <BrowserConnect wallet={wallet} t={t} />
          <Problem wallet={wallet} />
        </PFoot>
      )}
    </Panel>
  );
}

function BrowserLines({ wallet, t }: { wallet: Wallet; t: WalletT }) {
  const label = networkLabel(APP_CHAIN_ID);
  const ok = wallet.guard?.ok !== false;
  return (
    <>
      <Lines
        lines={[
          {
            label: t('connectedAs'),
            value: (
              <span className="app-mono" data-wallet-address>
                {wallet.address}
              </span>
            ),
          },
          {
            label: t('networkTitle'),
            value: (
              <span data-wallet-network={ok ? 'ok' : 'chain_mismatch'}>
                {ok ? t('networkOk', { name: label.name, note: label.note }) : t('networkWrong', { name: label.name })}
              </span>
            ),
          },
        ]}
      />
      <PanelKeys>
        {!ok && (
          <Key variant="grey" onClick={() => void wallet.switchNetwork()}>
            {t('switchNetwork')}
          </Key>
        )}
        <Key variant="line" onClick={wallet.disconnect}>
          {t('disconnect')}
        </Key>
      </PanelKeys>
      <PFoot bare>
        <TextField
          label={t('idleLabel')}
          hint={t('idleHint')}
          inputMode="numeric"
          value={wallet.idleMinutes === null ? '' : String(wallet.idleMinutes)}
          onChange={(event) => {
            const text = event.target.value.trim();
            wallet.setIdleMinutes(/^[1-9]\d{0,4}$/.test(text) ? Number(text) : null);
          }}
        />
      </PFoot>
    </>
  );
}

export function RecentPanel({ address, t, locale }: { address: string; t: WalletT; locale: string }) {
  const { t: tt } = transfersCopy.useCopy();
  const transport = useApi();
  const explorer = useMemo(() => createExplorerApi(transport), [transport]);
  const feed = useResource(
    (signal) => explorer.addressTxs(APP_CHAIN_ID, address, signal),
    `wallet-home:recent:${address.toLowerCase()}`,
  ).resource;
  const all = has('activity') ? WALLET_SECTIONS.activity : '/money/activity';
  const rows =
    feed.status === 'ready'
      ? activityRows(feed.data.rows, [], [], address, null, {
          sent: tt('activitySent'),
          received: tt('activityReceived'),
          call: tt('activityCall'),
          rawUnits: (amount) => tt('rawUnitsOf', { amount }),
        }).slice(0, 3)
      : [];
  return (
    <Panel title={t('recentTitle')} label={t('recentTitle')} action={<PanelLink href={all}>{t('recentAll')}</PanelLink>}>
      {feed.status === 'loading' ? (
        <Skel rows={2} label={t('recentTitle')} />
      ) : feed.status === 'failed' ? (
        <Note name={t('recentUnread')} />
      ) : rows.length === 0 ? (
        <PLine>{t('recentEmpty')}</PLine>
      ) : (
        <Rows label={t('recentTitle')}>
          {rows.map((row) => (
            <li key={row.hash}>
              <Row
                lead={lead(row.mine ? 'send' : 'receive')}
                name={row.what}
                sub={localeDateTime(new Date(row.time * 1000), { dateStyle: 'medium', timeStyle: 'short' }, locale)}
                trailing={
                  <span className="app-row__end">
                    <span className="app-row__note">{row.status === 'confirmed' ? tt('activityConfirmed') : tt('activityFailed')}</span>
                  </span>
                }
                href={`/chain/tx/${row.hash}`}
              />
            </li>
          ))}
        </Rows>
      )}
    </Panel>
  );
}
