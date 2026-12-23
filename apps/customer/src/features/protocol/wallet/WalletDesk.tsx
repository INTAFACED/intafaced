import { useState, type ReactNode } from 'react';
import { div, formatAmount, parseAmount } from '@intafaced/money-math';
import {
  Coin,
  Icon,
  Key,
  Pane,
  PaneEmpty,
  PaneRow,
  PaneStack,
  PaneTabs,
  Shares,
  Skel,
  Stats,
  StatusWord,
  Tag,
  Workspace,
  type SharePart,
  type Stat,
  Press,
} from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/wallet.css';
import { coinHref } from '../../../app/navigation';
import { isHiddenPath } from '../../../app/feature-registry';
import { navigate } from '../../../app/location';
import { marketName, num } from '../../../data';
import { usePreferences } from '../../../shared/preferences';
import { clockTime, dayIn, stamp } from '../../../shared/time';
import type { MoveStart, PartnerRead } from '../../money';
import type { VenueUp } from '../../trade';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import type { useEmbeddedWallet } from '../embedded-wallet/use-embedded-wallet';
import { POST_QUANTUM_PATH } from '../post-quantum/signing-link';
import { WALLET_SECTIONS, walletSections } from '../routes';
import { accountLinkOf } from '../venue-wallet/AccountLink';
import { shortAddress } from './eip1193';
import { receivePayload } from './transfer';
import type { WalletAddress } from './use-wallet-address';
import { isZero, totalOf, type Held, type HeldRow, type ReceiveOn, type WalletMove, type WalletMoves } from './wallet-home-data';
import { AddressCode, RECEIVE_ID, ReceiveLines, useLinks, usePqStatus, type Wallet, type WalletT } from './wallet-home-parts';
import { NO_FIGURE } from '../../../shared/money';

export const DESK_MOVES = 40;
const HIDDEN = '••••';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Own = ReturnType<typeof useEmbeddedWallet>;
type Backup = 'done' | 'due' | 'later' | null;
type Trading = { state: string; valueUsd: string | null } | null;

const focusReceive = () => {
  const pane = document.getElementById(RECEIVE_ID);
  pane?.scrollIntoView({ block: 'nearest' });
  pane?.querySelector<HTMLElement>('button')?.focus();
};

function Masked({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return <span className="app-num app-mask">{hidden ? HIDDEN : children}</span>;
}

function heldRows(held: Held): HeldRow[] {
  return held.state === 'read' ? [held.coin, held.gas, ...held.others] : [];
}

function walletValue(held: Held): { total: string | null; unvalued: number } {
  const rows = heldRows(held);
  const unvalued = rows.filter((row) => row.valueUsd === null && (row.amount === null || !isZero(row.amount))).length;
  const priced = rows.flatMap((row) => (row.valueUsd === null ? [] : [row.valueUsd]));
  return { total: totalOf(priced, unvalued > 0 || (held.state === 'read' && held.unread.length > 0)), unvalued };
}

function shareOf(value: string | null, total: string | null): string | null {
  if (value === null || total === null) return null;
  const whole = parseAmount(total);
  return whole > 0n ? formatAmount(div(parseAmount(value), whole, 'floor')) : null;
}

function priceOf(row: HeldRow): string | null {
  if (row.valueUsd === null || row.amount === null || isZero(row.amount)) return null;
  return formatAmount(div(parseAmount(row.valueUsd), parseAmount(row.amount)));
}

function leftOf(iso: string | null | undefined, now: number, t: WalletT): string {
  if (!iso) return t('desk_noEnd');
  const left = Date.parse(iso) - now;
  if (left <= 0) return t('desk_ended');
  if (left >= DAY) return t('desk_leftDays', { n: String(Math.floor(left / DAY)) });
  if (left >= HOUR) return t('desk_leftHours', { n: String(Math.floor(left / HOUR)) });
  return t('desk_leftMinutes', { n: String(Math.max(1, Math.floor(left / MINUTE))) });
}

function DeskActions({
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
  const sendHidden = isHiddenPath(WALLET_SECTIONS.send);
  return (
    <div className="wl-keys" role="group" aria-label={t('actions')}>
      <Key variant="lime" onClick={fresh || !venueOn ? focusReceive : () => onMove('deposit')}>
        <Icon name="deposit" small />
        {t('act_deposit')}
      </Key>
      {!fresh && venueOn && (
        <Key variant="grey" onClick={() => onMove('withdraw')}>
          <Icon name="withdraw" small />
          {t('act_withdraw')}
        </Key>
      )}
      {!fresh && !sendHidden && (
        <Key variant="grey" aria-label={t('act_sendName')} onClick={venueOn ? () => onMove('send') : () => navigate(WALLET_SECTIONS.send)}>
          <Icon name="send" small />
          {t('act_send')}
        </Key>
      )}
      {!fresh && venueOn && spending && (
        <Key variant="grey" onClick={() => onMove('pay')}>
          <Icon name="pay" small />
          {t('act_pay')}
        </Key>
      )}
      <Key variant="grey" onClick={focusReceive}>
        <Icon name="receive" small />
        {t('receiveTitle')}
      </Key>
    </div>
  );
}

function WalletButton({ view, held, onOpen, t }: { view: WalletAddress; held: Held; onOpen: () => void; t: WalletT }) {
  const { hideBalances } = usePreferences();
  const read = view.readable && held.state === 'read' ? held : null;
  const name =
    hideBalances || !read || read.held.coin === null
      ? t('homeTitle')
      : t('cardName', { amount: num.cents(read.held.coin), coin: read.coin.symbol });
  return (
    <Press className="wl-title" aria-label={name} aria-haspopup="dialog" onClick={onOpen}>
      {t('homeTitle')}
      <Icon name="chevdown" small />
    </Press>
  );
}

function Head({
  view,
  held,
  backup,
  trading,
  partner,
  spendingUsd,
  venue,
  network,
  fresh,
  onOpen,
  onMove,
  t,
}: {
  view: WalletAddress;
  held: Held;
  backup: Backup;
  trading: Trading;
  partner: PartnerRead;
  spendingUsd: string | null;
  venue: VenueUp | null;
  network: string;
  fresh: boolean;
  onOpen: () => void;
  onMove: (start: MoveStart) => void;
  t: WalletT;
}) {
  const { hideBalances, timeZone } = usePreferences();
  const read = view.readable && held.state === 'read' ? held : null;
  const rows = read ? heldRows(read) : [];
  const value = walletValue(held);
  const partly = read && read.unread.length > 0 ? t('inWalletPartly', { what: read.unread.join(', ') }) : null;
  const unknown = !view.readable ? t('cardWrongNetwork') : held.state === 'unread' ? t('desk_unread') : t('desk_reading');
  const money = (amount: string | null, words = t('desk_notValued')) =>
    amount === null ? <span className="wl-quiet">{words}</span> : <Masked hidden={hideBalances}>{num.money(amount)}</Masked>;
  const stats: Stat[] = [
    {
      key: 'value',
      label: t('desk_value'),
      value: read ? money(value.total, partly ? t('desk_unread') : undefined) : <span className="wl-quiet">{unknown}</span>,
      sub:
        partly ??
        (read && value.unvalued > 0
          ? t('desk_unvalued', { n: String(value.unvalued) })
          : t('desk_valueSub', { network: read ? read.networks.join(', ') : network })),
      testId: 'wallet-desk-value',
    },
    {
      key: 'coin',
      label: read?.coin.symbol ?? 'USDC',
      value: read && read.held.coin !== null ? <Masked hidden={hideBalances}>{num.cents(read.held.coin)}</Masked> : NO_FIGURE,
      sub: t('tokenSub'),
    },
    {
      key: 'gas',
      label: read?.gas.symbol ?? 'ETH',
      value: read && read.held.gas !== null ? <Masked hidden={hideBalances}>{num.coin(read.held.gas)}</Masked> : NO_FIGURE,
      sub: read?.held.gasUsd ? <Masked hidden={hideBalances}>≈ {num.money(read.held.gasUsd)}</Masked> : t('ethSub'),
    },
    ...(venue
      ? [
          {
            key: 'trading',
            label: (
              <a className="wl-link" href={WALLET_SECTIONS.venue}>
                {t('desk_trading')}
              </a>
            ),
            value: trading?.state === 'read' ? money(trading.valueUsd) : <span className="wl-quiet">{t('desk_unread')}</span>,
            sub: venue.venue.displayName,
          },
        ]
      : []),
    ...(partner.state === 'none'
      ? []
      : [
          {
            key: 'spending',
            label: (
              <a className="wl-link" href="/money">
                {t('spendTitle')}
              </a>
            ),
            value:
              partner.state === 'read' ? (
                money(partner.rows.length === 0 ? '0' : spendingUsd, t('spendUnvalued'))
              ) : (
                <span className="wl-quiet">
                  {partner.state === 'reading' ? t('desk_reading') : partner.verify ? t('desk_unopened') : t('desk_unread')}
                </span>
              ),
            sub: partner.state === 'read' ? partner.label : undefined,
          },
        ]),
  ];
  const parts: SharePart[] = rows
    .filter((row) => row.amount !== null && !isZero(row.amount))
    .map((row) => {
      const share = shareOf(row.valueUsd, value.total);
      return {
        key: row.key,
        label: marketName(row.symbol),
        value: row.valueUsd === null ? t('desk_notValued') : hideBalances ? HIDDEN : num.money(row.valueUsd),
        note: share === null ? undefined : num.share(share),
        share: share === null ? 0 : Number(share),
      };
    });
  return (
    <Pane
      level={1}
      title={<WalletButton view={view} held={held} onOpen={onOpen} t={t} />}
      sub={
        <span className="wl-who">
          <Tag>{view.source === 'made' ? t('cardPasskey') : t('cardBrowser')}</Tag>
          <span className="app-mono">{shortAddress(view.address ?? '')}</span>
          {backup === 'due' && <StatusWord tone="waiting">{t('cardBackupDue')}</StatusWord>}
          {!view.readable && <StatusWord tone="waiting">{t('cardWrongNetwork')}</StatusWord>}
          {read && <span>{t('homeRead', { time: clockTime(Date.parse(read.asOf), timeZone) })}</span>}
        </span>
      }
      tools={<DeskActions fresh={fresh} venueOn={venue !== null} spending={partner.state === 'read'} onMove={onMove} t={t} />}
      testId="wallet-desk-head"
    >
      <WalletTabs t={t} />
      <div className="wl-head">
        <Stats lead items={stats} label={t('homeTitle')} />
        {parts.length > 0 && value.total !== null && <Shares parts={parts} label={t('desk_split')} />}
      </div>
    </Pane>
  );
}

function Assets({
  wallet,
  view,
  held,
  network,
  onRetry,
  t,
}: {
  wallet: Wallet;
  view: WalletAddress;
  held: Held;
  network: string;
  onRetry: () => void;
  t: WalletT;
}) {
  const { hideBalances } = usePreferences();
  const rows = heldRows(held);
  const value = walletValue(held);
  const use = (row: HeldRow) =>
    held.state === 'read' && row === held.coin
      ? t('tokenSub')
      : held.state === 'read' && row === held.gas
        ? t('ethSub')
        : held.state === 'read' && row.network !== held.coin.network
          ? t('desk_otherUseOn', { network: row.network })
          : t('desk_otherUse');
  return (
    <Pane
      title={t('inWalletTitle')}
      count={held.state === 'read' && view.readable ? rows.length : undefined}
      flush
      testId="wallet-desk-assets"
    >
      {!view.readable ? (
        <PaneEmpty
          action={
            <Key variant="grey" onClick={() => void wallet.switchNetwork()}>
              {t('switchNetwork')}
            </Key>
          }
        >
          {t('networkWrong', { name: network })}
        </PaneEmpty>
      ) : held.state === 'reading' ? (
        <div className="wl-pad">
          <Skel rows={2} label={t('inWalletTitle')} />
        </div>
      ) : held.state === 'unread' ? (
        <PaneEmpty
          action={
            <Key variant="quiet" onClick={onRetry}>
              {t('retry')}
            </Key>
          }
        >
          {t('inWalletUnread')}
        </PaneEmpty>
      ) : (
        <table className="wl-table">
          <caption className="app-sr">{t('inWalletTitle')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('desk_colAsset')}</th>
              <th scope="col">{t('desk_colUse')}</th>
              <th scope="col" data-wide="">
                {t('desk_colNetwork')}
              </th>
              <th scope="col" data-end="">
                {t('desk_colAmount')}
              </th>
              <th scope="col" data-end="">
                {t('desk_colPrice')}
              </th>
              <th scope="col" data-end="">
                {t('desk_colValue')}
              </th>
              <th scope="col" data-end="">
                {t('desk_colShare')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const share = shareOf(row.valueUsd, value.total);
              const price = priceOf(row);
              return (
                <tr key={row.key} data-asset={row.symbol} data-network={row.network}>
                  <th scope="row">
                    <a className="wl-asset" href={coinHref(row.symbol)}>
                      <Coin asset={row.symbol} />
                      <b>{marketName(row.symbol)}</b>
                    </a>
                  </th>
                  <td>{use(row)}</td>
                  <td data-wide="">{row.network}</td>
                  <td data-end="">
                    {row.amount === null ? (
                      <span className="wl-quiet">{t('chainUnread')}</span>
                    ) : (
                      <Masked hidden={hideBalances}>{num.coin(row.amount)}</Masked>
                    )}
                  </td>
                  <td data-end="">{price === null ? <span className="wl-quiet">{NO_FIGURE}</span> : num.priceUsd(price)}</td>
                  <td data-end="">
                    {row.valueUsd === null ? (
                      <span className="wl-quiet">{row.amount !== null && isZero(row.amount) ? NO_FIGURE : t('desk_notValued')}</span>
                    ) : (
                      <Masked hidden={hideBalances}>{num.money(row.valueUsd)}</Masked>
                    )}
                  </td>
                  <td data-end="">{share === null ? <span className="wl-quiet">{NO_FIGURE}</span> : num.share(share)}</td>
                </tr>
              );
            })}
          </tbody>
          {value.total !== null && (
            <tfoot>
              <tr>
                <th scope="row" colSpan={2} data-span="">
                  {t('desk_value')}
                  {value.unvalued > 0 && <small> · {t('desk_unvalued', { n: String(value.unvalued) })}</small>}
                </th>
                <td data-wide="" />
                <td colSpan={2} />
                <td data-end="">
                  <Masked hidden={hideBalances}>{num.money(value.total)}</Masked>
                </td>
                <td data-end="">{value.unvalued > 0 ? <span className="wl-quiet">{NO_FIGURE}</span> : num.share('1')}</td>
              </tr>
            </tfoot>
          )}
        </table>
      )}
      {view.readable && held.state === 'read' && held.unread.length > 0 ? (
        <p role="status" className="wl-pad wl-quiet" data-testid="wallet-home-unread">
          {t('inWalletPartly', { what: held.unread.join(', ') })}
        </p>
      ) : null}
    </Pane>
  );
}

type Permission = {
  key: string;
  icon: 'trade' | 'desk' | 'plug' | 'key';
  who: string;
  may: string;
  address: string | null;
  since: string | null;
  ends: string | null;
  state: ReactNode;
  href?: string;
  onPress?: () => void;
  testId?: string;
};

function Permissions({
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
  const now = Date.now();
  const connections = links.status === 'ready' ? links.data.connections : [];
  const link = links.status === 'ready' ? accountLinkOf(connections, address, now, links.data.made) : null;
  const found = connections.find((c) => c.address.toLowerCase() === address.toLowerCase());
  const current = session.status === 'ready' ? session.data.current : null;
  const desk = current?.state === 'live' ? current : null;
  const made = links.status === 'ready' ? links.data.made?.address.toLowerCase() : undefined;
  const others = connections.filter(
    (c) => c.address.toLowerCase() !== address.toLowerCase() && c.status === 'live' && Date.parse(c.expiresAt) > now,
  );
  const linkWord =
    links.status === 'failed' ? (
      <span className="wl-quiet">{t('chainUnread')}</span>
    ) : link === null ? (
      <span className="wl-quiet">{t('desk_reading')}</span>
    ) : link === 'live' ? (
      <StatusWord tone="done">{t('connConnected')}</StatusWord>
    ) : link === 'expired' ? (
      <StatusWord tone="waiting">{t('connExpired')}</StatusWord>
    ) : link === 'blocked' ? (
      <StatusWord tone="waiting">{t('connBlocked')}</StatusWord>
    ) : (
      <StatusWord>{t('connNot')}</StatusWord>
    );
  const rows: Permission[] = [
    venue
      ? {
          key: 'venue',
          icon: 'trade',
          who: t('connVenue'),
          may: t('desk_mayVenue', { venue: venue.venue.displayName }),
          address: link === 'live' || link === 'expired' ? address : null,
          since: link === 'live' || link === 'expired' ? (found?.connectedAt ?? null) : null,
          ends: link === 'live' || link === 'expired' ? (found?.expiresAt ?? null) : null,
          state: linkWord,
          href: WALLET_SECTIONS.venue,
        }
      : {
          key: 'venue',
          icon: 'trade',
          who: t('connVenue'),
          may: t('connVenueOff'),
          address: null,
          since: null,
          ends: null,
          state: <StatusWord>{t('connNot')}</StatusWord>,
          href: WALLET_SECTIONS.venue,
        },
    ...(desk
      ? [
          {
            key: 'desk',
            icon: 'desk' as const,
            who: t('connDesk'),
            may: t('connDeskSub'),
            address: desk.agentAddress,
            since: null,
            ends: desk.validUntil ?? null,
            state: <StatusWord tone="done">{t('connAllowed')}</StatusWord>,
            href: view.source === 'made' ? WALLET_SECTIONS.embedded : WALLET_SECTIONS.venue,
          },
        ]
      : []),
    ...(view.source === 'browser'
      ? [
          {
            key: 'browser',
            icon: 'plug' as const,
            who: wallet.connected?.info.name ?? t('cardBrowser'),
            may: t('desk_mayBrowser'),
            address,
            since: null,
            ends: view.readable && link === 'live' ? (found?.expiresAt ?? null) : null,
            state: view.readable ? (
              <StatusWord tone="done">{t('connConnected')}</StatusWord>
            ) : (
              <StatusWord tone="waiting">{t('cardWrongNetwork')}</StatusWord>
            ),
            onPress: onConnect,
            testId: 'wallet-desk-browser',
          },
        ]
      : []),
    ...others.map((c) => ({
      key: c.address,
      icon: c.address.toLowerCase() === made ? ('key' as const) : ('plug' as const),
      who: c.address.toLowerCase() === made ? t('homeTitle') : t('cardBrowser'),
      may: t('desk_mayOther'),
      address: c.address,
      since: c.connectedAt,
      ends: c.expiresAt,
      state: <StatusWord tone="done">{t('connConnected')}</StatusWord>,
      onPress: onConnect,
    })),
  ];
  const day = (iso: string | null) => (iso ? stamp(iso, timeZone) : NO_FIGURE);
  return (
    <Pane
      title={t('desk_whoTitle')}
      count={rows.length}
      flush
      tools={
        <Key variant="quiet" onClick={onConnect}>
          <Icon name="plug" small />
          {t('connOwn')}
        </Key>
      }
      testId="wallet-desk-permissions"
    >
      <table className="wl-table">
        <caption className="app-sr">{t('desk_whoTitle')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('desk_colWho')}</th>
            <th scope="col">{t('desk_colMay')}</th>
            <th scope="col" data-wide="">
              {t('desk_colAddress')}
            </th>
            <th scope="col" data-wide="">
              {t('desk_colSince')}
            </th>
            <th scope="col" data-mid="">
              {t('desk_colEnds')}
            </th>
            <th scope="col" data-end="">
              {t('desk_colLeft')}
            </th>
            <th scope="col">{t('desk_colState')}</th>
            <th scope="col">
              <span className="app-sr">{t('desk_manage')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} data-permission={row.key} data-testid={row.testId}>
              <th scope="row">
                <span className="wl-asset">
                  <Icon name={row.icon} small />
                  <b>{row.who}</b>
                </span>
              </th>
              <td data-wrap="">{row.may}</td>
              <td data-wide="">
                {row.address ? (
                  <span className="app-mono">{shortAddress(row.address)}</span>
                ) : (
                  <span className="wl-quiet">{NO_FIGURE}</span>
                )}
              </td>
              <td data-wide="">{day(row.since)}</td>
              <td data-mid="">{row.ends ? day(row.ends) : <span className="wl-quiet">{row.address ? t('connNoEnd') : NO_FIGURE}</span>}</td>
              <td data-end="">{row.address ? leftOf(row.ends, now, t) : <span className="wl-quiet">{NO_FIGURE}</span>}</td>
              <td>{row.state}</td>
              <td data-end="">
                {row.href ? (
                  <a className="wl-link" href={row.href} aria-label={t('desk_manageOf', { who: row.who })}>
                    {t('desk_manage')}
                  </a>
                ) : (
                  <Press className="wl-link" aria-label={t('desk_manageOf', { who: row.who })} onClick={row.onPress}>
                    {t('desk_manage')}
                  </Press>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Pane>
  );
}

const MOVE_ICON: Record<WalletMove['name'], 'deposit' | 'withdraw' | 'receive' | 'send'> = {
  toTrading: 'deposit',
  fromTrading: 'withdraw',
  received: 'receive',
  sent: 'send',
};

function WalletTabs({ t }: { t: WalletT }) {
  return (
    <div className="wl-tabs">
      <PaneTabs
        label={t('sections')}
        tabs={walletSections().map((id) => ({ id, label: t(`section_${id}`) }))}
        value="overview"
        onChange={(next) => navigate(WALLET_SECTIONS[next])}
      />
    </div>
  );
}

function History({ moves, coin, network, t }: { moves: WalletMoves; coin: string; network: string; t: WalletT }) {
  const { timeZone, hideBalances } = usePreferences();
  const today = dayIn(new Date().toISOString(), timeZone);
  const when = (iso: string) =>
    dayIn(iso, timeZone) === today ? t('recentToday', { time: clockTime(Date.parse(iso), timeZone) }) : stamp(iso, timeZone);
  const amountOf = (line: WalletMove) =>
    `${line.direction === 'in' ? '+' : '−'}${!line.baseUnits && marketName(line.asset) === 'USDC' ? num.cents(line.amount) : num.exact(line.amount)}`;
  const stateOf = (line: WalletMove) =>
    line.state === 'completed' ? (
      <StatusWord tone="done">{t('recentDone')}</StatusWord>
    ) : line.state === 'failed' || line.state === 'not_credited' ? (
      <StatusWord tone="waiting">{t('recentFailed')}</StatusWord>
    ) : (
      <StatusWord tone="live">{t('recentMoving')}</StatusWord>
    );
  const withOf = (line: WalletMove) =>
    line.name === 'toTrading' || line.name === 'fromTrading'
      ? t('desk_withTrading')
      : line.counterparty
        ? `${t(line.direction === 'in' ? 'desk_from' : 'desk_to', { address: shortAddress(line.counterparty) })} · ${line.sourceName}`
        : line.sourceName;
  const lines = moves.state === 'read' ? moves.lines : [];
  const partly = moves.state === 'read' && moves.unread.length > 0 ? t('recentPartly', { networks: moves.unread.join(', ') }) : null;
  return (
    <Pane
      title={t('desk_historyTitle')}
      count={moves.state === 'read' ? lines.length : undefined}
      fill
      flush
      tools={
        <a className="wl-link" href="/money/activity">
          {t('recentAll')}
          <Icon name="chev" small />
        </a>
      }
      testId="wallet-desk-history"
    >
      {moves.state === 'reading' ? (
        <div className="wl-pad">
          <Skel rows={3} label={t('desk_historyTitle')} />
        </div>
      ) : moves.state === 'unread' ? (
        <PaneEmpty>{t('recentUnread')}</PaneEmpty>
      ) : lines.length === 0 ? (
        partly ? null : (
          <PaneEmpty>{t('desk_historyNone', { coin, network })}</PaneEmpty>
        )
      ) : (
        <table className="wl-table">
          <caption className="app-sr">{t('desk_historyTitle')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('desk_colWhen')}</th>
              <th scope="col">{t('desk_colWhat')}</th>
              <th scope="col" data-wide="">
                {t('desk_colWith')}
              </th>
              <th scope="col" data-end="">
                {t('desk_colAmount')}
              </th>
              <th scope="col">{t('desk_colAsset')}</th>
              <th scope="col">{t('desk_colState')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id} data-move={line.name}>
                <td>{when(line.at)}</td>
                <th scope="row">
                  <a className="wl-asset" href="/money/activity">
                    <Icon name={MOVE_ICON[line.name]} small />
                    <b>{t(`recent_${line.name}`, { asset: marketName(line.asset) })}</b>
                  </a>
                </th>
                <td data-wide="">{withOf(line)}</td>
                <td data-end="" data-trend={line.direction === 'in' && line.state === 'completed' ? 'gain' : undefined}>
                  <Masked hidden={hideBalances}>{amountOf(line)}</Masked>
                  {line.baseUnits && <small> {t('recentUnits')}</small>}
                </td>
                <td>{marketName(line.asset)}</td>
                <td>{stateOf(line)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {partly ? (
        <p className="wl-pad wl-quiet" data-testid="wallet-desk-history-partly">
          {partly}
        </p>
      ) : null}
    </Pane>
  );
}

function Receive({ address, chainId, receives, t }: { address: string; chainId: number; receives: readonly ReceiveOn[]; t: WalletT }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copy = () => {
    if (!navigator.clipboard) return setCopied('failed');
    navigator.clipboard.writeText(address).then(
      () => setCopied('copied'),
      () => setCopied('failed'),
    );
  };
  return (
    <Pane id={RECEIVE_ID} title={t('receiveTitle')} sub={receives.map(({ network }) => network).join(', ')} testId="wallet-desk-receive">
      <div className="wl-receive">
        <AddressCode value={receivePayload(address, chainId)} label={t('receiveCode')} failed={t('qrFailed')}>
          {(code) => <div className="wl-qr">{code}</div>}
        </AddressCode>
        <div className="wl-receive__words">
          <span className="wl-quiet">{t('receiveAddress')}</span>
          <span className="app-mono wl-address">{address}</span>
          <Key variant="grey" aria-label={copied === 'copied' ? undefined : t('receiveCopy')} onClick={copy}>
            <Icon name="copy" small />
            {copied === 'copied' ? t('homeCopied') : t('receiveCopyShort')}
          </Key>
        </div>
      </div>
      {copied === 'failed' && (
        <p className="wl-warn" role="alert">
          {t('receiveCopyFailed')}
        </p>
      )}
      <ReceiveLines
        receives={receives}
        codeOn={chainId}
        draw={(key, line) => (
          <p key={key} className="wl-note">
            {line}
          </p>
        )}
      />
    </Pane>
  );
}

function Protection({
  view,
  own,
  backup,
  onBackup,
  onFreeze,
  t,
}: {
  view: WalletAddress;
  own: Own;
  backup: Backup;
  onBackup: () => void;
  onFreeze: () => void;
  t: WalletT;
}) {
  const pq = usePqStatus();
  const provider = own.provider?.displayName;
  const made = view.source === 'made';
  const pqOn = pq.status === 'ready' ? pq.data.available && Boolean(pq.data.account) : null;
  const checks = [made ? backup === 'done' : null, made ? provider !== undefined : null, pqOn];
  const known = checks.filter((check) => check !== null);
  const pqWord =
    pq.status === 'loading' ? (
      <span className="wl-quiet">{t('desk_reading')}</span>
    ) : pq.status === 'failed' ? (
      <span className="wl-quiet">{t('chainUnread')}</span>
    ) : pqOn ? (
      <StatusWord tone="done">{t('pqOn')}</StatusWord>
    ) : (
      <StatusWord>{t('pqOff')}</StatusWord>
    );
  const row = (key: string, icon: 'shield' | 'key' | 'lock' | 'freeze', name: string, state: ReactNode, action: ReactNode) => (
    <tr key={key} data-protection={key}>
      <th scope="row">
        <span className="wl-asset">
          <Icon name={icon} small />
          {name}
        </span>
      </th>
      <td>{state}</td>
      <td data-end="">{action}</td>
    </tr>
  );
  return (
    <Pane
      title={t('protectionTitle')}
      count={known.length > 0 ? t('desk_inPlace', { n: String(known.filter(Boolean).length), of: String(known.length) }) : undefined}
      tone={backup === 'due' ? 'warn' : undefined}
      flush
      tools={
        <a className="wl-link" href="/uc/safe">
          {t('securityLink')}
        </a>
      }
      testId="wallet-desk-protection"
    >
      <table className="wl-table wl-table--side">
        <caption className="app-sr">{t('protectionTitle')}</caption>
        <tbody>
          {row(
            'backup',
            'shield',
            t('keptBackup'),
            !made ? (
              <span className="wl-quiet">{t('desk_backupBrowser')}</span>
            ) : backup === 'done' ? (
              <StatusWord tone="done">{t('backupDone')}</StatusWord>
            ) : backup === 'due' ? (
              <StatusWord tone="waiting">{t('backupNotDone')}</StatusWord>
            ) : backup === 'later' ? (
              <StatusWord>{t('desk_backupLater')}</StatusWord>
            ) : (
              <span className="wl-quiet">{t('desk_reading')}</span>
            ),
            made && backup !== 'done' ? (
              <Key variant={backup === 'due' ? 'lime' : 'quiet'} onClick={onBackup}>
                {t('desk_backupKey')}
              </Key>
            ) : made ? (
              <Press className="wl-link" onClick={onBackup}>
                {t('desk_manage')}
              </Press>
            ) : null,
          )}
          {row(
            'passkey',
            'key',
            t('passkeyTitle'),
            made && provider ? <span>{provider}</span> : <span className="wl-quiet">{t('passkeyNone')}</span>,
            <a className="wl-link" href={WALLET_SECTIONS.embedded} aria-label={t('desk_manageOf', { who: t('passkeyTitle') })}>
              {t('desk_manage')}
            </a>,
          )}
          {row(
            'pq',
            'lock',
            t('desk_pq'),
            <span data-pq-entry="">{pqWord}</span>,
            <a className="wl-link" href={POST_QUANTUM_PATH} aria-label={t('desk_manageOf', { who: t('pqTitle') })}>
              {t('desk_manage')}
            </a>,
          )}
          {row(
            'freeze',
            'freeze',
            t('freezeTitle'),
            <span className="wl-quiet">{t('keptFreezeNote')}</span>,
            <Key variant="quiet" onClick={onFreeze}>
              {t('desk_freezeKey')}
            </Key>,
          )}
        </tbody>
      </table>
    </Pane>
  );
}

function Spending({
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
  const figure = !read ? null : partner.rows.length === 0 ? num.money('0') : valueUsd === null ? t('spendUnvalued') : num.money(valueUsd);
  const line = (icon: 'pay' | 'lock' | 'shield' | 'bank', name: string, note: string, go: { href: string } | { onPress: () => void }) => (
    <li>
      {'href' in go ? (
        <a className="wl-line" href={go.href}>
          <Icon name={icon} small />
          <span>{name}</span>
          <small>{note}</small>
        </a>
      ) : (
        <Press className="wl-line" onClick={go.onPress}>
          <Icon name={icon} small />
          <span>{name}</span>
          <small>{note}</small>
        </Press>
      )}
    </li>
  );
  return (
    <Pane
      title={t('spendTitle')}
      count={read && partner.label ? partner.label : undefined}
      tools={
        <a className="wl-link" href="/money" aria-label={t('desk_manageOf', { who: t('spendTitle') })}>
          {t('desk_open')}
          <Icon name="chev" small />
        </a>
      }
      testId="wallet-desk-spending"
    >
      {partner.state === 'reading' ? (
        <Skel rows={1} label={t('spendTitle')} />
      ) : figure !== null ? (
        <p className="wl-figure">
          <Masked hidden={hideBalances}>{figure}</Masked>
          {card && <small>{t('spendCard', { tail: card })}</small>}
        </p>
      ) : (
        <p className="wl-note">{partner.state === 'unread' && !verify ? t('spendUnread') : t('spendNone')}</p>
      )}
      <ul className="wl-lines">
        {read && onMove ? line('pay', t('act_pay'), t('spendPayNote'), { onPress: () => onMove('pay') }) : null}
        {read && card ? line('lock', t('spendCard', { tail: card }), t('spendCardNote'), { href: '/bank/cards' }) : null}
        {verify ? line('shield', t('spendVerify'), t('spendVerifyNote'), { href: '/verification' }) : null}
        {line('bank', t('spendAdd'), t('spendAddNote'), { href: isHiddenPath('/bank/ramps/new') ? '/money' : '/bank/ramps/new' })}
      </ul>
    </Pane>
  );
}

export function WalletDesk({
  wallet,
  view,
  own,
  venue,
  chainId,
  network,
  held,
  receives,
  trading,
  partner,
  spendingUsd,
  card,
  moves,
  backup,
  fresh,
  onRetry,
  onSheet,
  onMove,
  t,
}: {
  wallet: Wallet;
  view: WalletAddress;
  own: Own;
  venue: VenueUp | null;
  chainId: number;
  network: string;
  held: Held;
  receives: readonly ReceiveOn[];
  trading: Trading;
  partner: PartnerRead;
  spendingUsd: string | null;
  card: string | null;
  moves: WalletMoves;
  backup: Backup;
  fresh: boolean;
  onRetry: () => void;
  onSheet: (sheet: 'wallet' | 'connect' | 'backup' | 'freeze') => void;
  onMove: (start: MoveStart) => void;
  t: WalletT;
}) {
  const coin = held.state === 'read' ? held.coin.symbol : 'USDC';
  return (
    <Workspace
      label={t('homeTitle')}
      testId="wallet-desk"
      side={
        <>
          <Receive address={view.address ?? ''} chainId={chainId} receives={receives} t={t} />
          <Protection view={view} own={own} backup={backup} onBackup={() => onSheet('backup')} onFreeze={() => onSheet('freeze')} t={t} />
          <Spending partner={partner} valueUsd={spendingUsd} card={card} onMove={venue ? onMove : null} t={t} />
        </>
      }
      sideLabel={t('desk_sideLabel')}
    >
      <Head
        view={view}
        held={held}
        backup={backup}
        trading={trading}
        partner={partner}
        spendingUsd={spendingUsd}
        venue={venue}
        network={network}
        fresh={fresh}
        onOpen={() => onSheet('wallet')}
        onMove={onMove}
        t={t}
      />
      <Assets wallet={wallet} view={view} held={held} network={network} onRetry={onRetry} t={t} />
      <Permissions wallet={wallet} view={view} venue={venue} onConnect={() => onSheet('connect')} t={t} />
      <History moves={moves} coin={coin} network={network} t={t} />
    </Workspace>
  );
}

export function WalletDeskWaiting({ t }: { t: WalletT }) {
  return (
    <Workspace label={t('homeTitle')} side={<Pane title={t('receiveTitle')}>{<Skel rows={4} label={t('restoring')} />}</Pane>}>
      <Pane level={1} title={t('homeTitle')} sub={t('restoring')}>
        <WalletTabs t={t} />
        <Skel rows={2} label={t('restoring')} />
      </Pane>
      <Pane title={t('inWalletTitle')}>
        <Skel rows={3} label={t('restoring')} />
      </Pane>
      <Pane title={t('desk_whoTitle')} fill>
        <Skel rows={3} label={t('restoring')} />
      </Pane>
    </Workspace>
  );
}

export function WalletDeskBefore({ own, trouble, onConnect, t }: { own: Own; trouble: string | null; onConnect: () => void; t: WalletT }) {
  const { t: te } = embeddedWalletCopy.useCopy();
  const provider = own.provider?.displayName ?? null;
  const create = own.userId ? (
    <Key variant="lime" disabled={own.busy} onClick={() => void own.create()}>
      <Icon name="key" small />
      {own.busy ? te('creating') : te('create')}
    </Key>
  ) : (
    <Key variant="lime" href="/login?redirect=%2Fwallet">
      <Icon name="key" small />
      {te('create')}
    </Key>
  );
  const connect = (
    <Key variant="grey" onClick={onConnect}>
      <Icon name="plug" small />
      {t('connOwn')}
    </Key>
  );
  const compare: [string, string, string][] = [
    [t('desk_rowKey'), provider ? t('desk_rowKeyMade', { provider }) : t('desk_rowKeyMadeAny'), t('desk_rowKeyOwn')],
    [t('desk_rowSeed'), te('cardNoSeed'), t('desk_rowSeedOwn')],
    [t('desk_rowSign'), t('desk_rowSignMade'), t('desk_rowSignOwn')],
    [t('desk_rowBackup'), t('desk_rowBackupMade'), t('desk_rowBackupOwn')],
    [t('desk_rowWe'), t('desk_rowWeBoth'), t('desk_rowWeBoth')],
  ];
  const kept: ['key' | 'freeze' | 'shield', string, string][] = [
    ['key', t('keptPasskey'), t('keptPasskeyNote')],
    ['freeze', t('freezeTitle'), t('keptFreezeNote')],
    ['shield', t('keptBackup'), t('keptBackupNote')],
  ];
  return (
    <Workspace
      label={t('homeTitle')}
      testId="wallet-desk"
      sideLabel={t('desk_sideLabel')}
      side={
        <>
          <Pane title={t('keptTitle')} flush>
            <table className="wl-table wl-table--side">
              <caption className="app-sr">{t('keptTitle')}</caption>
              <tbody>
                {kept.map(([icon, name, note]) => (
                  <tr key={name}>
                    <th scope="row">
                      <span className="wl-asset">
                        <Icon name={icon} small />
                        {name}
                      </span>
                    </th>
                    <td>{note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Pane>
        </>
      }
    >
      <Pane level={1} title={t('homeTitle')} sub={t('homeLine')}>
        <WalletTabs t={t} />
        <Stats
          lead
          label={t('homeTitle')}
          items={[
            {
              key: 'value',
              label: t('desk_value'),
              value: <span className="wl-quiet">{t('desk_noWallet')}</span>,
              sub: t('desk_noWalletSub'),
            },
            { key: 'coin', label: 'USDC', value: NO_FIGURE, sub: t('tokenSub') },
            { key: 'gas', label: 'ETH', value: NO_FIGURE, sub: t('ethSub') },
          ]}
        />
      </Pane>
      {trouble && (
        <Pane title={t('passkeyTitle')} tone="warn">
          <p className="wl-warn" role="alert">
            {trouble}
          </p>
        </Pane>
      )}
      <PaneRow cols="minmax(0, 1fr)">
        <Pane title={t('desk_chooseTitle')} flush testId="wallet-desk-choose">
          <table className="wl-table wl-table--compare">
            <caption className="app-sr">{t('desk_chooseTitle')}</caption>
            <thead>
              <tr>
                <td />
                <th scope="col">
                  <span className="wl-asset">
                    <Icon name="passkey" small />
                    <b>{t('desk_madeCol')}</b>
                  </span>
                </th>
                <th scope="col">
                  <span className="wl-asset">
                    <Icon name="plug" small />
                    <b>{t('desk_ownCol')}</b>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {compare.map(([aspect, madeWords, ownWords]) => (
                <tr key={aspect}>
                  <th scope="row">{aspect}</th>
                  <td>{madeWords}</td>
                  <td>{ownWords}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td />
                <td>{create}</td>
                <td>{connect}</td>
              </tr>
            </tfoot>
          </table>
        </Pane>
      </PaneRow>
      <PaneStack>
        <Pane title={t('inWalletTitle')} flush fill>
          <table className="wl-table">
            <caption className="app-sr">{t('inWalletTitle')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('desk_colAsset')}</th>
                <th scope="col">{t('desk_colUse')}</th>
                <th scope="col" data-end="">
                  {t('desk_colAmount')}
                </th>
                <th scope="col" data-end="">
                  {t('desk_colValue')}
                </th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['USDC', t('tokenSub')],
                  ['ETH', t('ethSub')],
                ] as const
              ).map(([symbol, use]) => (
                <tr key={symbol}>
                  <th scope="row">
                    <span className="wl-asset">
                      <Coin asset={symbol} />
                      <b>{symbol}</b>
                    </span>
                  </th>
                  <td>{use}</td>
                  <td data-end="">
                    <span className="wl-quiet">{t('desk_noWallet')}</span>
                  </td>
                  <td data-end="">
                    <span className="wl-quiet">{NO_FIGURE}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="wl-note wl-pad">{t('inWalletGhost')}</p>
        </Pane>
      </PaneStack>
    </Workspace>
  );
}
