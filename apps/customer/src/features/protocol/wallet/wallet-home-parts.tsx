import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrivalCard,
  Coin,
  Door,
  EmptyPreview,
  ErrLine,
  Fail,
  Icon,
  Key,
  MetalCard,
  Note,
  Panel,
  PLine,
  QrBox,
  ActionBar,
  type QuickAction,
  Row,
  Rows,
  Skel,
  StatusWord,
  Tag,
  Tags,
  type IconName,
} from '@intafaced/ui/app';
import { encodeQr } from '@intafaced/ui/app';
import { coinHref } from '../../../app/navigation';
import { isHiddenPath } from '../../../app/feature-registry';
import { navigate } from '../../../app/location';
import { marketName, num, splitNumber } from '../../../data';
import { usePreferences, type Preferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { clockTime, dayIn, stamp } from '../../../shared/time';
import type { MoveStart, PartnerRead } from '../../money';
import { useApi, useSession } from '../../session';
import type { VenueUp } from '../../trade';
import { BetaMoney } from '../BetaMoney';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import { createTradingSessionApi } from '../embedded-wallet/trading-session';
import type { useEmbeddedWallet } from '../embedded-wallet/use-embedded-wallet';
import { createPostQuantumApi } from '../post-quantum/post-quantum-api';
import { POST_QUANTUM_PATH } from '../post-quantum/signing-link';
import { WALLET_SECTIONS } from '../routes';
import { dayOf } from '../../money';
import { accountLinkOf } from '../venue-wallet/AccountLink';
import { useConnects } from '../venue-wallet/connect-wallet';
import { depositCoin } from '../venue-wallet/venue-account-api';
import { createVenueWalletApi } from '../venue-wallet/venue-wallet-api';
import { walletCopy } from './copy';
import { shortAddress } from './eip1193';
import { receivePayload } from './transfer';
import type { WalletAddress } from './use-wallet-address';
import type { Held, HeldRow, ReceiveOn, WalletMove, WalletMoves } from './wallet-home-data';
import type { useWallet } from './WalletProvider';

export type WalletT = ReturnType<typeof walletCopy.forLocale>['t'];
export type Wallet = ReturnType<typeof useWallet>;
export type HomeSheet = 'wallet' | 'connect' | 'backup' | 'freeze' | null;
type Own = ReturnType<typeof useEmbeddedWallet>;

export const RECEIVE_ID = 'receive';
const HIDDEN = '••••';
const lead = (name: IconName) => <Icon name={name} small />;
const side = (words: ReactNode) => <span className="app-label app-t2">{words}</span>;
const headLink = (href: string, words: string) => (
  <a className="app-link" href={href}>
    {words}
  </a>
);
const toTheCent = (amount: string) => (amount.split('.')[1] ?? '').replace(/0+$/, '').length <= 2;
const end = (word: ReactNode, note?: ReactNode) => (
  <span className="app-row__end">
    {word}
    {note !== undefined && <span className="app-row__note">{note}</span>}
  </span>
);
const scrollToReceive = () => document.getElementById(RECEIVE_ID)?.scrollIntoView({ block: 'center' });

export function BeforeWallet({ own, onConnect, t }: { own: Own; onConnect: () => void; t: WalletT }) {
  const { t: te } = embeddedWalletCopy.useCopy();
  const provider = own.provider?.displayName;
  return (
    <div className="app-walletchoice">
      <Panel label={t('homeTitle')}>
        <Note
          center
          disc="money"
          name={t('homeTitle')}
          sub={te('cardBody')}
          keys={
            <>
              <Tags>
                <Tag>{te('cardNoSeed')}</Tag>
                {provider ? <Tag>{t('passkeyKept', { provider })}</Tag> : null}
              </Tags>
              {own.userId ? (
                <Key variant="lime" disabled={own.busy} onClick={() => void own.create()}>
                  <Icon name="key" small />
                  {own.busy ? te('creating') : te('create')}
                </Key>
              ) : (
                <Key variant="lime" href="/login?redirect=%2Fwallet">
                  <Icon name="key" small />
                  {te('create')}
                </Key>
              )}
              <Door onPress={onConnect}>{t('connOwn')}</Door>
            </>
          }
        />
      </Panel>
    </div>
  );
}

export function WalletPreview({ t }: { t: WalletT }) {
  const rows: [string, string, string][] = [
    ['USDC', t('tokenSub'), '0.00'],
    ['ETH', t('ethSub'), '0'],
  ];
  return (
    <Panel surface="ledger" title={t('inWalletTitle')} label={t('inWalletTitle')}>
      <EmptyPreview
        preview={
          <Rows>
            {rows.map(([symbol, sub, value]) => (
              <li key={symbol}>
                <Row lead={<Coin asset={symbol} />} name={symbol} sub={sub} value={value} />
              </li>
            ))}
          </Rows>
        }
        words={t('inWalletGhost')}
      />
    </Panel>
  );
}

export function HowKept({ t }: { t: WalletT }) {
  const rows: [IconName, string, string][] = [
    ['key', t('keptPasskey'), t('keptPasskeyNote')],
    ['lock', t('freezeTitle'), t('keptFreezeNote')],
    ['shield', t('keptBackup'), t('keptBackupNote')],
  ];
  return (
    <Panel surface="ledger" title={t('keptTitle')} label={t('keptTitle')}>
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

export function WalletCard({
  view,
  held,
  backup,
  onOpen,
  t,
}: {
  view: WalletAddress;
  held: Held;
  backup: 'done' | 'due' | 'later' | null;
  onOpen: () => void;
  t: WalletT;
}) {
  const { hideBalances } = usePreferences();
  const read = view.readable && held.state === 'read' ? held : null;
  const amount = read && read.held.coin !== null ? num.cents(read.held.coin) : '—';
  const { whole, cents } = splitNumber(amount);
  const coin = read?.coin.symbol ?? 'USDC';
  const gas = read?.gas.symbol ?? 'ETH';
  const status = !view.readable ? (
    <StatusWord tone="waiting">{t('cardWrongNetwork')}</StatusWord>
  ) : backup === 'due' ? (
    <StatusWord tone="waiting">{t('cardBackupDue')}</StatusWord>
  ) : view.source === 'browser' || backup !== null ? (
    <StatusWord tone="done">{t('cardReady')}</StatusWord>
  ) : null;
  return (
    <div className="app-walletcard" data-surface="cnc-titanium">
      <MetalCard
        name={hideBalances || !read ? t('homeTitle') : t('cardName', { amount, coin })}
        onPress={onOpen}
        label={
          <>
            {t('homeTitle')} <Tag>{view.source === 'made' ? t('cardPasskey') : t('cardBrowser')}</Tag>
          </>
        }
        corner={<span className="app-metal__addr app-mono">{shortAddress(view.address ?? '')}</span>}
        figure={
          hideBalances ? (
            HIDDEN
          ) : (
            <>
              {whole}
              {cents ? <span className="app-hero__cents">{cents}</span> : null}
            </>
          )
        }
        unit={coin}
        hidden={hideBalances}
        foot={
          <>
            <span>
              {gas}{' '}
              <span className="app-num app-mask">
                {hideBalances ? HIDDEN : read && read.held.gas !== null ? num.coin(read.held.gas) : '—'}
              </span>
            </span>
            <span className="app-grow" />
            {status}
          </>
        }
      />
    </div>
  );
}

function Actions({
  fresh,
  venueOn,
  spending,
  onMove,
  t,
}: {
  fresh: boolean;
  venueOn: boolean;
  spending: boolean;
  onMove: (start: MoveStart) => void;
  t: WalletT;
}) {
  type Id = MoveStart | 'receive';
  const sendHidden = isHiddenPath(WALLET_SECTIONS.send);
  const deposit: QuickAction<Id> = {
    id: 'deposit',
    icon: 'deposit',
    label: t('act_deposit'),
    onPress: fresh || !venueOn ? scrollToReceive : () => onMove('deposit'),
  };
  const send: QuickAction<Id> = {
    id: 'send',
    icon: 'send',
    label: t('act_send'),
    accessibleName: t('act_sendName'),
    onPress: venueOn ? () => onMove('send') : () => navigate(WALLET_SECTIONS.send),
  };
  const actions: QuickAction<Id>[] = fresh
    ? [deposit]
    : [
        deposit,
        ...(venueOn
          ? [{ id: 'withdraw' as const, icon: 'withdraw' as const, label: t('act_withdraw'), onPress: () => onMove('withdraw') }]
          : []),
        ...(sendHidden ? [] : [send]),
        venueOn && spending
          ? { id: 'pay', icon: 'pay', label: t('act_pay'), onPress: () => onMove('pay') }
          : { id: 'receive', icon: 'receive', label: t('receiveTitle'), onPress: scrollToReceive },
      ];
  return <ActionBar actions={actions} label={t('actions')} />;
}

function HeldLine({ row, sub, cents = false, t }: { row: HeldRow; sub?: string; cents?: boolean; t: WalletT }) {
  const { hideBalances } = usePreferences();
  const name = marketName(row.symbol);
  const unit = cents || row.valueUsd === null ? name : `≈ ${num.money(row.valueUsd)}`;
  return (
    <li data-asset={row.symbol} data-network={row.network}>
      <Row
        lead={<Coin asset={row.symbol} />}
        name={name}
        sub={sub}
        value={
          row.amount === null ? undefined : hideBalances ? (
            HIDDEN
          ) : (
            <span title={num.exact(row.amount)}>{cents ? num.cents(row.amount) : num.coin(row.amount)}</span>
          )
        }
        note={row.amount === null ? t('chainUnread') : hideBalances ? name : unit}
        href={coinHref(row.symbol)}
        masked
      />
    </li>
  );
}

export function InYourWallet({
  wallet,
  view,
  held,
  fresh,
  venueOn,
  spending,
  onRetry,
  onMove,
  network,
  t,
}: {
  wallet: Wallet;
  view: WalletAddress;
  held: Held;
  fresh: boolean;
  venueOn: boolean;
  spending: boolean;
  onRetry: () => void;
  onMove: (start: MoveStart) => void;
  network: string;
  t: WalletT;
}) {
  const { timeZone } = usePreferences();
  const several = held.state === 'read' && [held.coin, held.gas, ...held.others].some((row) => row.network !== held.coin.network);
  const on = (row: HeldRow, use?: string) => (several ? [use, row.network].filter(Boolean).join(' · ') : use);
  return (
    <Panel
      surface="ledger"
      title={t('inWalletTitle')}
      label={t('inWalletTitle')}
      count={view.readable && held.state === 'read' ? t('inWalletRead', { time: clockTime(Date.parse(held.asOf), timeZone) }) : undefined}
    >
      <Actions fresh={fresh} venueOn={venueOn} spending={spending} onMove={onMove} t={t} />
      <div className="app-ruled">
        {!view.readable ? (
          <Fail
            name={t('networkWrong', { name: network })}
            action={
              <Key variant="grey" onClick={() => void wallet.switchNetwork()}>
                {t('switchNetwork')}
              </Key>
            }
          />
        ) : held.state === 'reading' ? (
          <Skel rows={2} label={t('inWalletTitle')} />
        ) : held.state === 'unread' ? (
          <Fail
            name={t('inWalletUnread')}
            action={
              <Key variant="quiet" onClick={onRetry}>
                {t('retry')}
              </Key>
            }
          />
        ) : (
          <Rows label={t('inWalletTitle')}>
            <HeldLine row={held.coin} sub={on(held.coin, t('tokenSub'))} cents t={t} />
            <HeldLine row={held.gas} sub={on(held.gas, t('ethSub'))} t={t} />
            {held.others.map((row) => (
              <HeldLine key={row.key} row={row} sub={on(row)} t={t} />
            ))}
          </Rows>
        )}
        {view.readable && held.state === 'read' && held.unread.length > 0 ? (
          <p role="status" className="app-pline" data-testid="wallet-home-unread">
            {t('inWalletPartly', { what: held.unread.join(', ') })}
          </p>
        ) : null}
      </div>
    </Panel>
  );
}

export function OnItsWay({ moves, t }: { moves: WalletMoves; t: WalletT }) {
  if (moves.state !== 'read') return null;
  const { depositing, withdrawing } = moves;
  if (!depositing && !withdrawing) return null;
  const amount = depositing ?? withdrawing;
  const what = { amount: num.asSent(amount?.amount), asset: marketName(depositCoin({ asset: amount?.asset ?? '' })) };
  return (
    <ArrivalCard
      label={t('arriveLabel')}
      title={depositing ? t('arriveDeposit', what) : t('arriveWithdraw', what)}
      sub={
        depositing
          ? t('arriveConfirmations', { n: String(depositing.confirmations), of: String(depositing.required) })
          : t('arriveWithdrawSub')
      }
      stages={[
        { label: t('arriveSigned'), state: 'done' },
        { label: t('arriveNetwork'), state: 'now' },
        { label: depositing ? t('arriveArrived') : t('arriveInWallet'), state: 'next' },
      ]}
    />
  );
}

/** Which coin to send on which network, a line for each. `codeOn`: the one network the code beside it opens in the wallet that scans it. */
export function ReceiveLines({
  receives,
  codeOn,
  draw,
}: {
  receives: readonly ReceiveOn[];
  codeOn: number;
  draw: (key: string, line: string) => ReactNode;
}) {
  const { t, languageFor } = walletCopy.useCopy();
  const code = receives.length > 1 ? receives.find(({ chainId }) => chainId === codeOn) : undefined;
  const or = new Intl.ListFormat(languageFor('homeSend'), { type: 'disjunction' });
  return (
    <>
      {receives.map((on) =>
        draw(
          String(on.chainId),
          on.state === 'read'
            ? t('homeSend', { coins: or.format(on.coins), network: on.network })
            : t(on.state === 'reading' ? 'homeSendReading' : 'homeSendUnread', { network: on.network }),
        ),
      )}
      {code ? draw('code', t('homeCode', { network: code.network })) : null}
      {draw('else', t('homeElse'))}
    </>
  );
}

export function ReceivePanel({
  address,
  chainId,
  receives,
  t,
}: {
  address: string;
  chainId: number;
  receives: readonly ReceiveOn[];
  t: WalletT;
}) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = () => {
    if (!navigator.clipboard) return setCopied('failed');
    navigator.clipboard.writeText(address).then(
      () => setCopied('copied'),
      () => setCopied('failed'),
    );
  };
  const key = (
    <Key variant="grey" aria-label={copied === 'copied' ? undefined : t('receiveCopy')} onClick={copy}>
      <Icon name="copy" small />
      {copied === 'copied' ? t('homeCopied') : t('receiveCopyShort')}
    </Key>
  );
  return (
    <Panel surface="ledger" id={RECEIVE_ID} title={t('receiveTitle')} label={t('receiveTitle')}>
      <AddressCode value={receivePayload(address, chainId)} label={t('receiveCode')} failed={t('qrFailed')}>
        {(code) => <QrBox code={code} address={address} label={t('receiveAddress')} keys={key} />}
      </AddressCode>
      {copied === 'failed' && <ErrLine>{t('receiveCopyFailed')}</ErrLine>}
      <ReceiveLines receives={receives} codeOn={chainId} draw={(key, line) => <PLine key={key}>{line}</PLine>} />
      <BetaMoney chainId={receives.map((on) => on.chainId)} className="app-pline" />
    </Panel>
  );
}

export function AddressCode({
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

export function usePqStatus() {
  const transport = useApi();
  const pq = useMemo(() => createPostQuantumApi(transport), [transport]);
  return useResource((signal) => pq.status(signal), 'wallet-home:pq').resource;
}

export function ProtectionPanel({
  view,
  provider,
  backup,
  onBackup,
  onFreeze,
  t,
}: {
  view: WalletAddress;
  provider: string | undefined;
  backup: 'done' | 'due' | 'later' | null;
  onBackup: () => void;
  onFreeze: () => void;
  t: WalletT;
}) {
  const pq = usePqStatus();
  const pqWord =
    pq.status === 'loading' ? undefined : pq.status === 'failed' ? (
      side(t('chainUnread'))
    ) : pq.data.available && pq.data.account ? (
      <StatusWord tone="done">{t('pqOn')}</StatusWord>
    ) : (
      <StatusWord>{t('pqOff')}</StatusWord>
    );
  return (
    <Panel surface="ledger" title={t('protectionTitle')} label={t('protectionTitle')} action={headLink('/uc/safe', t('securityLink'))}>
      <Rows label={t('protectionTitle')}>
        {(backup === 'due' || backup === 'done') && (
          <li>
            <Row
              size="one"
              lead={lead('shield')}
              name={t('backupTitle')}
              trailing={
                backup === 'done' ? (
                  <StatusWord tone="done">{t('backupDone')}</StatusWord>
                ) : (
                  <StatusWord tone="waiting">{t('backupNotDone')}</StatusWord>
                )
              }
              onPress={onBackup}
              chevron
            />
          </li>
        )}
        <li data-pq-entry>
          <Row size="one" lead={lead('lock')} name={t('pqTitle')} trailing={pqWord} href={POST_QUANTUM_PATH} chevron />
        </li>
        <li>
          <Row
            size="one"
            lead={lead('key')}
            name={t('passkeyTitle')}
            trailing={side(view.source === 'made' && provider ? provider : t('passkeyNone'))}
            href={WALLET_SECTIONS.embedded}
            chevron
          />
        </li>
        <li>
          <Row lead={lead('freeze')} name={t('freezeTitle')} sub={t('freezeNote')} onPress={onFreeze} chevron />
        </li>
      </Rows>
    </Panel>
  );
}

export function SpendingPanel({
  partner,
  valueUsd,
  card,
  onMove,
  t,
}: {
  partner: PartnerRead;
  valueUsd: string | null;
  card: string | null;
  onMove: ((start: MoveStart) => void) | null;
  t: WalletT;
}) {
  const { hideBalances } = usePreferences();
  const read = partner.state === 'read';
  const verify = partner.state === 'unread' && partner.verify === true;
  const row = (icon: IconName, name: string, note: string, go: { href: string } | { onPress: () => void }) => (
    <li>
      <Row size="one" lead={lead(icon)} name={name} trailing={side(note)} {...go} chevron />
    </li>
  );
  return (
    <Panel
      surface="ledger"
      title={t('spendTitle')}
      label={t('spendTitle')}
      count={read && partner.label ? partner.label : undefined}
      href="/money"
    >
      <div className="app-moneyacct">
        {partner.state === 'reading' ? (
          <Skel rows={1} label={t('spendTitle')} />
        ) : read ? (
          <>
            <div className="app-moneyacct__fig app-num app-mask">
              {hideBalances
                ? HIDDEN
                : partner.rows.length === 0
                  ? num.money('0')
                  : valueUsd === null
                    ? t('spendUnvalued')
                    : num.money(valueUsd)}
            </div>
            {card ? (
              <div className="app-moneyacct__sub">
                {t('spendCardSub')} <span className="app-t1">{t('spendCardEnding', { tail: card })}</span>
              </div>
            ) : null}
          </>
        ) : partner.state === 'unread' && !verify ? (
          <p className="app-moneyacct__sub">{t('spendUnread')}</p>
        ) : (
          <p className="app-moneyacct__sub">{t('spendNone')}</p>
        )}
        <Rows label={t('spendTitle')}>
          {read && onMove ? row('pay', t('act_pay'), t('spendPayNote'), { onPress: () => onMove('pay') }) : null}
          {read && card ? row('lock', t('spendCard', { tail: card }), t('spendCardNote'), { href: '/bank/cards' }) : null}
          {verify ? row('shield', t('spendVerify'), t('spendVerifyNote'), { href: '/verification' }) : null}
          {row('bank', t('spendAdd'), t('spendAddNote'), { href: isHiddenPath('/bank/ramps/new') ? '/money' : '/bank/ramps/new' })}
        </Rows>
      </div>
    </Panel>
  );
}

export function useLinks(address: string) {
  const { api, userId } = useSession();
  const venue = useMemo(() => createVenueWalletApi(api), [api]);
  const trading = useMemo(() => createTradingSessionApi(api), [api]);
  const connects = useConnects();
  const links = useResource(
    (signal) => (userId ? venue.status(signal) : Promise.resolve({ ok: true as const, data: { connections: [], made: null } })),
    `wallet-home:links:${userId ?? 'out'}:${connects}`,
  ).resource;
  const session = useResource(
    (signal) => trading.session(address, signal),
    `wallet-home:session:${address.toLowerCase()}:${connects}`,
  ).resource;
  return { links, session };
}

export function ConnectedPanel({
  wallet,
  view,
  venue,
  onConnect,
  t,
}: {
  wallet: Wallet;
  view: WalletAddress;
  venue: VenueUp | null;
  onConnect: () => void;
  t: WalletT;
}) {
  const { timeZone } = usePreferences();
  const address = view.address ?? '';
  const { links, session } = useLinks(address);
  const day = (iso: string) => t('connUntil', { time: stamp(iso, timeZone).split(',')[0] ?? '' });
  const connections = links.status === 'ready' ? links.data.connections : [];
  const link = links.status === 'ready' ? accountLinkOf(connections, address, Date.now(), links.data.made) : null;
  const found = connections.find((c) => c.address.toLowerCase() === address.toLowerCase() && c.status === 'live');
  const until = link === 'live' && found ? day(found.expiresAt) : undefined;
  const linkWord =
    links.status === 'failed' ? (
      side(t('chainUnread'))
    ) : link === null ? null : link === 'live' ? (
      <StatusWord tone="done">{t('connConnected')}</StatusWord>
    ) : link === 'expired' ? (
      <StatusWord tone="waiting">{t('connExpired')}</StatusWord>
    ) : link === 'blocked' ? (
      <StatusWord tone="waiting">{t('connBlocked')}</StatusWord>
    ) : (
      <StatusWord>{t('connNot')}</StatusWord>
    );
  const current = session.status === 'ready' ? session.data.current : null;
  const desk = current?.state === 'live' ? current : null;
  const browser = view.source === 'browser' ? wallet : null;
  const others = connections.filter(
    (c) => c.address.toLowerCase() !== address.toLowerCase() && c.status === 'live' && Date.parse(c.expiresAt) > Date.now(),
  );
  const made = links.status === 'ready' ? links.data.made?.address.toLowerCase() : undefined;
  return (
    <Panel surface="ledger" title={t('connTitle')} label={t('connTitle')} action={<Door onPress={onConnect}>{t('connOwn')}</Door>}>
      <Rows label={t('connTitle')}>
        <li>
          {venue ? (
            <Row
              lead={lead('trade')}
              name={t('connVenue')}
              sub={t('connVenueSub', { venue: venue.venue.displayName })}
              trailing={linkWord ? end(linkWord, until) : undefined}
              href={WALLET_SECTIONS.venue}
              chevron
            />
          ) : (
            <Row lead={lead('trade')} name={t('connVenue')} sub={t('connVenueOff')} href={WALLET_SECTIONS.venue} chevron />
          )}
        </li>
        {desk && (
          <li>
            <Row
              lead={lead('desk')}
              name={t('connDesk')}
              sub={t('connDeskSub')}
              trailing={end(
                <StatusWord tone="done">{t('connAllowed')}</StatusWord>,
                desk.validUntil ? t('connUntil', { time: stamp(desk.validUntil, timeZone) }) : t('connNoEnd'),
              )}
              href={view.source === 'made' ? WALLET_SECTIONS.embedded : WALLET_SECTIONS.venue}
              chevron
            />
          </li>
        )}
        {browser && (
          <li data-browser-wallet>
            <Row
              lead={lead('plug')}
              name={browser.connected?.info.name ?? t('cardBrowser')}
              sub={<span className="app-mono">{shortAddress(address)}</span>}
              trailing={end(
                view.readable ? (
                  <StatusWord tone="done">{t('connConnected')}</StatusWord>
                ) : (
                  <StatusWord tone="waiting">{t('cardWrongNetwork')}</StatusWord>
                ),
                view.readable ? until : undefined,
              )}
              onPress={onConnect}
              chevron
            />
          </li>
        )}
        {others.map((c) => (
          <li key={c.address}>
            <Row
              lead={lead(c.address.toLowerCase() === made ? 'key' : 'plug')}
              name={c.address.toLowerCase() === made ? t('homeTitle') : t('cardBrowser')}
              sub={<span className="app-mono">{shortAddress(c.address)}</span>}
              trailing={end(<StatusWord tone="done">{t('connConnected')}</StatusWord>, day(c.expiresAt))}
              onPress={onConnect}
              chevron
            />
          </li>
        ))}
      </Rows>
    </Panel>
  );
}

const MOVE_ICON: Record<WalletMove['name'], IconName> = {
  toTrading: 'deposit',
  fromTrading: 'withdraw',
  received: 'receive',
  sent: 'send',
};

/** What the list of moves leaves out, in words, or null when it is whole. */
export function movesGap(moves: WalletMoves, t: WalletT, zone: Preferences['timeZone']): string | null {
  if (moves.state !== 'read') return null;
  const said = moves.covered.flatMap(({ network, coins, since, partly }) => [
    t('recentCovered', { network, coins, day: dayOf(since, zone) }),
    ...(partly ? [t('recentCoinPartly', { asset: partly })] : []),
  ]);
  if (moves.unread.length > 0) said.unshift(t('recentPartly', { networks: moves.unread.join(', ') }));
  return said.join(' ') || null;
}

export function RecentPanel({ moves, t }: { moves: WalletMoves; t: WalletT }) {
  const { timeZone, hideBalances } = usePreferences();
  const today = dayIn(new Date().toISOString(), timeZone);
  const when = (iso: string) =>
    dayIn(iso, timeZone) === today ? t('recentToday', { time: clockTime(Date.parse(iso), timeZone) }) : stamp(iso, timeZone);
  const amountOf = (line: WalletMove) =>
    `${line.direction === 'in' ? '+' : '−'}${!line.baseUnits && marketName(line.asset) === 'USDC' && toTheCent(line.amount) ? num.cents(line.amount) : num.exact(line.amount)}${line.baseUnits ? ` ${t('recentUnits')}` : ''}`;
  const stateOf = (line: WalletMove) =>
    line.state === 'completed'
      ? t('recentDone')
      : line.state === 'failed' || line.state === 'not_credited'
        ? t('recentFailed')
        : t('recentMoving');
  const gap = movesGap(moves, t, timeZone);
  const lines = moves.state === 'read' ? moves.lines : [];
  const coins = new Set(lines.map((line) => marketName(line.asset)));
  const one = coins.size === 1 ? [...coins][0] : undefined;
  return (
    <Panel
      surface="ledger"
      title={t('recentTitle')}
      label={t('recentTitle')}
      count={one}
      action={headLink('/money/activity', t('recentAll'))}
    >
      {moves.state === 'reading' ? (
        <Skel rows={3} label={t('recentTitle')} />
      ) : moves.state === 'unread' ? (
        <Fail name={t('recentUnread')} />
      ) : (
        <Rows label={t('recentTitle')}>
          {lines.map((line) => (
            <li key={line.id} data-move={line.name}>
              <Row
                lead={lead(MOVE_ICON[line.name])}
                name={t(`recent_${line.name}`, { asset: marketName(line.asset) })}
                sub={line.sourceName ? `${when(line.at)} · ${line.sourceName}` : when(line.at)}
                value={hideBalances ? HIDDEN : one ? amountOf(line) : `${amountOf(line)} ${marketName(line.asset)}`}
                note={stateOf(line)}
                trend={line.direction === 'in' && line.state === 'completed' ? 'gain' : undefined}
                href="/money/activity"
                masked
              />
            </li>
          ))}
        </Rows>
      )}
      {gap ? <PLine>{gap}</PLine> : null}
    </Panel>
  );
}
