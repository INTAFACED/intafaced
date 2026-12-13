import { useMemo } from 'react';
import { BentoGrid, BentoTile, Panel, Split } from '@intafaced/ui/app';
import type { PartnerWithdrawable } from '..';
import { Shown } from './money-parts';
import { collateralPar, type Standing } from './standing';
import type { VenueRead } from './standing-data';
import type { WalletRead } from './where-it-sits';
import { tilesOf, type LockedPart, type Tile } from './where-tiles';
import type { whereCopy } from './where-it-sits-copy';
import type { DepositsRead, OutRead } from './WhereSide';
import { pendingWithdrawals } from './standing-data';
import { num } from '../../../data';

type T = ReturnType<typeof whereCopy.useCopy>['t'];
type Polled<D> = { data: D | null; failure: { message?: string } | null };

const LOCKED_WORD = {
  'in-orders': 'Tile locked in-orders',
  collateral: 'Tile locked collateral',
  stake: 'Tile locked stake',
  delegated: 'Tile locked delegated',
  unstaking: 'Tile locked unstaking',
  locked: 'Tile locked locked',
} as const satisfies Record<LockedPart['kind'], string>;

function joined(items: readonly string[], t: T): string {
  if (items.length <= 1) return items[0] ?? '';
  return t('Total line and', { a: items.slice(0, -1).join(', '), b: items[items.length - 1] ?? '' });
}

const shownAsset = (asset: string): string => collateralPar(asset) ?? asset;

export function WhereTiles({
  standing,
  venue,
  wallet,
  partner,
  deposits,
  withdrawals,
  hidden,
  t,
}: {
  standing: Standing;
  venue: Polled<VenueRead>;
  wallet: Polled<WalletRead>;
  partner: PartnerWithdrawable;
  deposits: DepositsRead;
  withdrawals: OutRead;
  hidden: boolean;
  t: T;
}) {
  const walletMissing = wallet.data?.ok ? wallet.data.unread : [];
  const walletUnknown = wallet.data?.ok && wallet.data.rows.length === 0 && walletMissing.length > 0;
  const outgoing = useMemo(() => pendingWithdrawals(withdrawals.data), [withdrawals.data]);
  const tiles = useMemo(() => {
    const out = outgoing.map((w) => ({ asset: w.asset, amount: w.amount }));
    const prices = new Map<string, string>();
    for (const part of standing.parts) for (const row of part.rows) if (row.priceUsd !== null) prices.set(row.asset, row.priceUsd);
    return tilesOf({
      venue: venue.data?.rows ?? null,
      wallet: wallet.data?.ok && !walletUnknown ? wallet.data.rows.map((row) => ({ asset: row.symbol, amount: row.amount })) : null,
      partner: partner.state === 'none' ? 'none' : partner.state === 'read' ? partner.rows : null,
      moving:
        deposits.status === 'ready'
          ? [...deposits.data.value.filter((d) => d.status === 'confirming').map((d) => ({ asset: d.asset, amount: d.amount })), ...out]
          : out.length > 0
            ? out
            : null,
      priceOf: (asset) => prices.get(asset) ?? null,
    });
  }, [standing, venue.data, wallet.data, walletUnknown, partner, deposits, outgoing]);

  const reading = {
    withdrawable: (!venue.data && !venue.failure) || (!wallet.data && !wallet.failure) || partner.state === 'reading',
    locked: !venue.data && !venue.failure,
    moving: deposits.status === 'loading' && outgoing.length === 0,
  };
  const free = [
    ...new Set([
      ...(wallet.data?.ok ? wallet.data.rows.filter((r) => /[1-9]/.test(r.amount)).map((r) => r.symbol) : []),
      ...(venue.data?.rows ?? []).filter((r) => /[1-9]/.test(r.withdrawable)).map((r) => shownAsset(r.asset)),
      ...(partner.state === 'read' ? partner.rows.filter((r) => r.amount !== null && /[1-9]/.test(r.amount)).map((r) => r.asset) : []),
    ]),
  ];
  const moving = deposits.status === 'ready' ? deposits.data.value.filter((d) => d.status === 'confirming') : [];
  const sentence = {
    withdrawable: [
      tiles.withdrawable.any
        ? t('Tile withdrawable sentence', { assets: joined(free, t) })
        : t((tiles.withdrawable.missing ?? []).length > 0 ? 'Tile withdrawable none answered' : 'Tile withdrawable none'),
      ...(tiles.withdrawable.missing ?? []).map((source) =>
        source === 'partner'
          ? partner.state === 'read'
            ? t('Tile missing partner', { partner: partner.label })
            : t('Tile missing partner unnamed')
          : t(source === 'wallet' ? 'Tile missing wallet' : 'Tile missing venue'),
      ),
      ...(walletMissing.length > 0 && !walletUnknown ? [t('Wallet unread', { tokens: walletMissing.join(', ') })] : []),
    ].join(' '),
    locked:
      tiles.lockedParts.length > 0
        ? `${joined(
            tiles.lockedParts.map((p) => t(LOCKED_WORD[p.kind], { amount: num.coin(p.amount), asset: shownAsset(p.asset) })),
            t,
          )}.`
        : t('Tile locked none'),
    moving: tiles.moving.any
      ? [
          ...(moving.length > 0
            ? [
                t('Tile moving sentence', {
                  amounts: joined(
                    moving.map((d) => `${num.coin(d.amount)} ${d.asset}`),
                    t,
                  ),
                }),
              ]
            : []),
          ...(outgoing.length > 0
            ? [
                t('Tile moving out sentence', {
                  amounts: joined(
                    outgoing.map((w) => `${num.coin(w.amount)} ${shownAsset(w.asset)}`),
                    t,
                  ),
                }),
              ]
            : []),
        ].join(' ')
      : t('Tile moving none'),
  };
  const shares = tiles.shares
    ? (['withdrawable', 'locked', 'moving'] as const).flatMap((key) => {
        const share = tiles.shares?.[key] ?? null;
        return share === null ? [] : [{ id: key, name: t(TILE_TITLE[key]), share: Number(share), shareText: num.share(share) }];
      })
    : [];
  return (
    <section aria-label={t('Tiles label')} data-testid="assets-tiles" className="app-grid">
      <BentoGrid cols={3} label={t('Tiles label')}>
        {(['withdrawable', 'locked', 'moving'] as const).map((key) => (
          <TileFace key={key} id={key} tile={tiles[key]} reading={reading[key]} sentence={sentence[key]} hidden={hidden} t={t} />
        ))}
      </BentoGrid>
      {shares.length > 1 ? (
        <Panel>
          <Split label={t('Tiles label')} parts={shares} />
        </Panel>
      ) : null}
    </section>
  );
}

const TILE_TITLE = { withdrawable: 'Tile withdrawable', locked: 'Tile locked', moving: 'Tile moving' } as const;
const NOT_KNOWN = {
  withdrawable: 'Tile not known withdrawable',
  locked: 'Tile not known locked',
  moving: 'Tile not known moving',
} as const;

function TileFace({
  id,
  tile,
  reading,
  sentence,
  hidden,
  t,
}: {
  id: keyof typeof TILE_TITLE;
  tile: Tile;
  reading: boolean;
  sentence: string;
  hidden: boolean;
  t: T;
}) {
  const value =
    reading || !tile.known ? (
      <span className="app-label app-t2">{reading ? t('Tile reading') : t(NOT_KNOWN[id])}</span>
    ) : !tile.any ? null : tile.valueUsd === null ? (
      <span className="app-label app-t2">{t('Tile no price')}</span>
    ) : (
      <Shown text={hidden ? null : num.money(tile.valueUsd)} hidden={hidden} />
    );
  const meta =
    reading || !tile.known
      ? undefined
      : `${sentence}${tile.unpriced.length > 0 && tile.valueUsd !== null ? ` ${t('Tile unpriced', { assets: tile.unpriced.join(', ') })}` : ''}`;
  return (
    <BentoTile
      testId="assets-tile"
      marks={{ 'data-tile': id, 'data-value-usd': tile.valueUsd ?? '' }}
      label={t(TILE_TITLE[id])}
      value={value}
      meta={meta}
      masked={!reading && tile.known && tile.any && tile.valueUsd !== null}
    />
  );
}
