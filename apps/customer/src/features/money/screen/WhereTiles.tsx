import { coinName } from '@intafaced/contracts/coin-name';
import { useCommandValue } from '../../../shared/command-values';
import { useMemo } from 'react';
import { Ledger, LedgerLine, HIDDEN_MASK } from '@intafaced/ui/app';
import type { PartnerWithdrawable } from '..';
import { noPartner, type PartnerRead } from './partner-read';
import { Shown } from './money-parts';
import { type Standing } from './standing';
import type { VenueRead } from './standing-data';
import { walletHoldings, type WalletNetwork } from './where-it-sits';
import { tilesOf, type LockedPart, type Tile } from './where-tiles';
import type { whereCopy } from './where-it-sits-copy';
import type { DepositsRead, OutRead } from './WhereSide';
import { pendingWithdrawals } from './standing-data';
import { num } from '../../../data';
import { isHiddenPath, marketName } from './deps';

type T = ReturnType<typeof whereCopy.useCopy>['t'];
type Polled<D> = { data: D | null; failure: { message?: string } | null };

const LOCKED_WORD = {
  'in-orders': 'Tile locked in-orders',
  collateral: 'Tile locked collateral',
  'kept-back': 'Tile locked kept-back',
  'set-aside': 'Tile locked set-aside',
  stake: 'Tile locked stake',
  delegated: 'Tile locked delegated',
  unstaking: 'Tile locked unstaking',
} as const satisfies Record<Exclude<LockedPart['kind'], 'locked'>, string>;

function joined(items: readonly string[], t: T): string {
  if (items.length <= 1) return items[0] ?? '';
  return t('Total line and', { a: items.slice(0, -1).join(', '), b: items[items.length - 1] ?? '' });
}

const NAMED_POSITIONS = 3;

function marginLine(
  positions: NonNullable<LockedPart['positions']>,
  held: { amount: string; asset: string },
  uses: string | null,
  t: T,
): string {
  if (positions.length > NAMED_POSITIONS) {
    const count = String(positions.length);
    return uses === null ? t('Tile locked margin many', { ...held, count }) : t('Tile locked short many', { ...held, count, uses });
  }
  const named = joined(
    positions.map(({ symbol, side }) => t(`Position ${side}`, { market: marketName(symbol) })),
    t,
  );
  return uses === null
    ? t('Tile locked margin', { ...held, positions: named })
    : t('Tile locked short', { ...held, positions: named, uses });
}

export function WhereTiles({
  onWithdraw,
  standing,
  venue,
  wallet,
  partner: withdrawable,
  partnerAccount,
  deposits,
  withdrawals,
  hidden,
  t,
}: {
  onWithdraw?: () => void;
  standing: Standing;
  venue: Polled<VenueRead>;
  wallet: readonly WalletNetwork[];
  partner: PartnerWithdrawable;
  partnerAccount: PartnerRead;
  deposits: DepositsRead;
  withdrawals: OutRead;
  hidden: boolean;
  t: T;
}) {
  const unopened = noPartner(partnerAccount);
  const partner = useMemo<PartnerWithdrawable>(
    () => (withdrawable.state === 'unread' && unopened ? { state: 'none' } : withdrawable),
    [withdrawable, unopened],
  );
  const partnerName = partner.state === 'read' ? partner.label : partnerAccount.state === 'read' ? partnerAccount.label : null;
  const held = useMemo(() => walletHoldings(wallet), [wallet]);
  const walletMissing = held.state === 'read' ? [...held.missing, ...held.elsewhere] : [];
  const walletRows = held.state === 'read' && (held.rows.length > 0 || held.missing.length === 0) ? held.rows : null;
  const outgoing = useMemo(() => pendingWithdrawals(withdrawals).filter((w) => !w.unanswered), [withdrawals]);
  const tiles = useMemo(() => {
    const out = outgoing.map((w) => ({ asset: w.asset, amount: w.amount }));
    const prices = new Map<string, string>();
    for (const part of standing.parts) for (const row of part.rows) if (row.priceUsd !== null) prices.set(row.asset, row.priceUsd);
    return tilesOf({
      venue: venue.data?.rows ?? null,
      wallet: walletRows?.map((row) => ({ asset: row.symbol, amount: row.amount })) ?? null,
      partner: partner.state === 'none' ? 'none' : partner.state === 'read' ? partner.rows : null,
      moving: withdrawals.failure
        ? null
        : deposits.status === 'ready'
          ? [...deposits.data.value.filter((d) => d.status === 'confirming').map((d) => ({ asset: d.asset, amount: d.amount })), ...out]
          : out.length > 0
            ? out
            : null,
      priceOf: (asset) => prices.get(asset) ?? null,
    });
  }, [standing, venue.data, walletRows, partner, deposits, outgoing, withdrawals.failure]);

  const readingPrices = standing.reading && !standing.prices;
  const reading = {
    withdrawable:
      readingPrices ||
      (!venue.data && !venue.failure) ||
      held.state === 'reading' ||
      partner.state === 'reading' ||
      (partner.state === 'unread' && partnerAccount.state === 'reading'),
    locked: readingPrices || (!venue.data && !venue.failure),
    moving: readingPrices || (!withdrawals.data && !withdrawals.failure) || (deposits.status === 'loading' && outgoing.length === 0),
  };
  const free = [
    ...new Set([
      ...(walletRows ?? []).filter((r) => /[1-9]/.test(r.amount)).map((r) => r.symbol),
      ...(venue.data?.rows ?? []).filter((r) => /[1-9]/.test(r.withdrawable)).map((r) => coinName(r.asset)),
      ...(partner.state === 'read' ? partner.rows.filter((r) => r.amount !== null && /[1-9]/.test(r.amount)).map((r) => r.asset) : []),
    ]),
  ];
  const moving = deposits.status === 'ready' ? deposits.data.value.filter((d) => d.status === 'confirming') : [];
  const heldOf = (p: LockedPart) => ({ amount: hidden ? HIDDEN_MASK : num.coin(p.amount), asset: coinName(p.asset) });
  const lockedLines: string[] = [];
  const unexplained: string[] = [];
  for (const p of tiles.lockedParts) {
    const held = heldOf(p);
    if (p.positions)
      lockedLines.push(marginLine(p.positions, held, p.uses === undefined ? null : hidden ? HIDDEN_MASK : num.coin(p.uses), t));
    else if (p.orders) lockedLines.push(t('Tile locked orders', { ...held, count: String(p.orders) }));
    else if (p.kind === 'locked') unexplained.push(`${held.amount} ${held.asset}`);
    else lockedLines.push(t(LOCKED_WORD[p.kind], held));
  }
  if (unexplained.length > 0) lockedLines.push(t('Tile locked locked', { amounts: joined(unexplained, t) }));
  const sentence = {
    withdrawable: [
      tiles.withdrawable.any
        ? t('Tile withdrawable sentence', { assets: joined(free, t) })
        : t(
            (tiles.withdrawable.missing ?? []).length + walletMissing.length > 0
              ? 'Tile withdrawable none answered'
              : 'Tile withdrawable none',
          ),
      ...(tiles.withdrawable.missing ?? []).map((source) =>
        source === 'partner'
          ? partnerName !== null
            ? t('Tile missing partner', { partner: partnerName })
            : t('Incomplete')
          : t(source === 'wallet' ? 'Tile missing wallet' : 'Tile missing venue'),
      ),
      ...(walletMissing.length > 0 && walletRows ? [t('Wallet unread', { tokens: walletMissing.join(', ') })] : []),
    ].join(' '),
    locked: lockedLines.length > 0 ? `${joined(lockedLines, t)}.` : t('Tile locked none'),
    moving: tiles.moving.any
      ? [
          ...(moving.length > 0
            ? [
                t('Tile moving sentence', {
                  amounts: joined(
                    moving.map((d) => `${hidden ? HIDDEN_MASK : num.coin(d.amount)} ${coinName(d.asset)}`),
                    t,
                  ),
                }),
              ]
            : []),
          ...(outgoing.length > 0
            ? [
                t('Tile moving out sentence', {
                  amounts: joined(
                    outgoing.map((w) => `${hidden ? HIDDEN_MASK : num.coin(w.amount)} ${coinName(w.asset)}`),
                    t,
                  ),
                }),
              ]
            : []),
        ].join(' ')
      : t('Tile moving none'),
  };
  const available = tiles.withdrawable;
  const availableUsd =
    !hidden && !reading.withdrawable && available.known && available.any && !available.missing?.length && !available.unpriced.length
      ? available.valueUsd
      : null;
  useCommandValue('available', availableUsd);
  const locked = tiles.lockedParts;
  const source = (kind: LockedPart['kind']) => locked.some((p) => p.kind === kind);
  const link = (id: keyof typeof TILE_TITLE) => {
    if (hidden || reading[id] || !tiles[id].known || !tiles[id].any) return;
    if (id === 'moving' && !isHiddenPath('/money/activity')) return '/money/activity';
    if (id === 'locked' && source('in-orders') && !isHiddenPath('/trade/orders')) return '/trade/orders';
    if (id === 'locked' && source('collateral') && !isHiddenPath('/trade/positions')) return '/trade/positions';
    return;
  };
  return (
    <Ledger id="liquidity-title" title={t('Liquidity')} testId="assets-tiles">
      {(['withdrawable', 'locked', 'moving'] as const).map((key) => (
        <TileFace
          key={key}
          id={key}
          href={link(key)}
          onPress={key === 'withdrawable' && availableUsd && /[1-9]/.test(availableUsd) ? onWithdraw : undefined}
          tile={tiles[key]}
          reading={reading[key]}
          sentence={sentence[key]}
          hidden={hidden}
          t={t}
        />
      ))}
    </Ledger>
  );
}

const TILE_TITLE = { withdrawable: 'Tile withdrawable', locked: 'Tile locked', moving: 'Tile moving' } as const;
const NOT_KNOWN = {
  withdrawable: 'Tile not known withdrawable',
  locked: 'Tile not known locked',
  moving: 'Tile not known moving',
} as const;

function TileFace({
  href,
  onPress,
  id,
  tile,
  reading,
  sentence,
  hidden,
  t,
}: {
  href?: string;
  onPress?: () => void;
  id: keyof typeof TILE_TITLE;
  tile: Tile;
  reading: boolean;
  sentence: string;
  hidden: boolean;
  t: T;
}) {
  const hasFigure = !reading && tile.known && tile.any && tile.valueUsd !== null;
  const value = hidden || hasFigure ? <Shown text={hidden ? null : num.money(tile.valueUsd)} hidden={hidden} /> : null;
  const meta =
    reading || !tile.known
      ? reading
        ? t('Tile reading')
        : t(NOT_KNOWN[id])
      : tile.any && tile.valueUsd === null
        ? `${t('Tile no price')} ${sentence}`
        : `${sentence}${tile.unpriced.length > 0 && tile.valueUsd !== null ? ` ${t('Tile unpriced', { assets: tile.unpriced.join(', ') })}` : ''}`;
  return (
    <LedgerLine
      icon={id === 'withdrawable' ? 'wallet' : id === 'locked' ? 'lock' : 'swap'}
      href={href}
      onPress={onPress}
      data-testid="assets-tile"
      data-tile={id}
      data-value-usd={hidden ? undefined : (tile.valueUsd ?? '')}
      label={t(TILE_TITLE[id])}
      value={value}
      note={hidden ? undefined : meta}
    />
  );
}
