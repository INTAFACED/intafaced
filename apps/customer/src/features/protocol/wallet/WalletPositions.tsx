import { useMemo } from 'react';
import { usePreferences } from '../../../shared/preferences';
import { useResource, type Resource } from '../../../shared/resource';
import { Note, Row, Rows, Skel } from '@intafaced/ui/app';
import { useApi } from '../../session';
import { createProtocolApi } from '../api';
import { createLiquidityApi } from '../liquidity/liquidity-api';
import { bpsPercent } from '../liquidity/format';
import { positionPath } from '../liquidity/Positions';
import { portfolioCopy, type PortfolioTranslate } from './portfolio-copy';
import { useWallet } from './WalletProvider';
import { num } from '../../../data';

const LEND_ROOM = '/dex/lend';
const VENUE_ROOM = '/dex/venue';

type Item = { key: string; kind: 'pool' | 'lending' | 'venue'; line: string; href: string | null };

const nonZero = (decimal: string) => /[1-9]/.test(decimal);
const shareBps = (shares: string, totalSupply: string) =>
  BigInt(totalSupply) === 0n ? 0 : Number((BigInt(shares) * 10_000n) / BigInt(totalSupply));

function settle<T>(resource: Resource<T>): { state: 'loading' } | { state: 'failed'; reason: string } | { state: 'ready'; data: T } {
  if (resource.status === 'loading') return { state: 'loading' };
  if (resource.status === 'failed') return { state: 'failed', reason: resource.failure.message };
  return { state: 'ready', data: resource.data };
}

export function WalletPositions() {
  const { language } = usePreferences();
  const { t } = portfolioCopy.forLocale(language);
  const wallet = useWallet();
  const transport = useApi();
  const protocol = useMemo(() => createProtocolApi(transport), [transport]);
  const liquidity = useMemo(() => createLiquidityApi(transport), [transport]);
  const account = wallet.status === 'connected' && wallet.address ? wallet.address : null;
  const none = () => Promise.resolve({ ok: true as const, data: null });
  const key = account?.toLowerCase() ?? 'none';
  const pools = useResource((signal) => (account ? liquidity.positions(account, signal) : none()), `wallet:positions:pools:${key}`);
  const lending = useResource(
    (signal) => (account ? protocol.lendingPosition(account, signal) : none()),
    `wallet:positions:lending:${key}`,
  );
  const venue = useResource((signal) => (account ? protocol.venueBalances(account, signal) : none()), `wallet:positions:venue:${key}`);
  if (!account) return <Note name={t('needsWallet')} />;

  const sources = [
    { kind: 'pool' as const, read: settle(pools.resource) },
    { kind: 'lending' as const, read: settle(lending.resource) },
    { kind: 'venue' as const, read: settle(venue.resource) },
  ];
  if (sources.some((s) => s.read.state === 'loading')) return <Skel rows={3} label={t('positionsTitle')} />;

  const items: Item[] = [];
  const unread: { kind: Item['kind']; reason: string }[] = [];
  const p = settle(pools.resource);
  if (p.state === 'failed') unread.push({ kind: 'pool', reason: p.reason });
  else if (p.state === 'ready' && p.data)
    for (const row of p.data.positions)
      items.push({
        key: `pool:${row.pool}`,
        kind: 'pool',
        line: t('poolLine', {
          pair: `${row.token0.symbol ?? row.token0.address} / ${row.token1.symbol ?? row.token1.address}`,
          fee: bpsPercent(row.feeBps),
          share: bpsPercent(shareBps(row.shares, row.totalSupply)),
        }),
        href: positionPath(row.pool, account),
      });
  const l = settle(lending.resource);
  if (l.state === 'failed') unread.push({ kind: 'lending', reason: l.reason });
  else if (l.state === 'ready' && l.data && (nonZero(l.data.collateral) || nonZero(l.data.debt)))
    items.push({
      key: `lending:${l.data.market}`,
      kind: 'lending',
      line: t('lendingLine', {
        collateral: num.exact(l.data.collateral),
        collateralToken: l.data.collateralToken.symbol ?? l.data.collateralToken.address,
        debt: num.exact(l.data.debt),
        borrowToken: l.data.borrowToken.symbol ?? l.data.borrowToken.address,
      }),
      href: LEND_ROOM,
    });
  const v = settle(venue.resource);
  if (v.state === 'failed') unread.push({ kind: 'venue', reason: v.reason });
  else if (v.state === 'ready' && v.data) {
    const held = v.data.assets.filter((a) => nonZero(a.total));
    if (held.length > 0)
      items.push({
        key: `venue:${v.data.venue}`,
        kind: 'venue',
        line: t('venueLine', { amounts: held.map((a) => `${num.exact(a.total)} ${a.token.symbol ?? a.token.address}`).join(', ') }),
        href: VENUE_ROOM,
      });
  }

  return (
    <>
      {items.length === 0 && unread.length === 0 ? (
        <Note name={t('positionsEmpty')} />
      ) : (
        <Rows label={t('positionsLabel')}>
          {items.map((item) => (
            <PositionItem key={item.key} item={item} t={t} />
          ))}
          {unread.map((u) => (
            <li key={`unread:${u.kind}`} data-position-kind={u.kind}>
              <p className="app-pline" role="status">
                {t('sourceUnread', { kind: kindLabel(u.kind, t), reason: u.reason })}
              </p>
            </li>
          ))}
        </Rows>
      )}
      <p className="app-pline">{t('positionsNote')}</p>
    </>
  );
}

function kindLabel(kind: Item['kind'], t: PortfolioTranslate): string {
  return kind === 'pool' ? t('kindPool') : kind === 'lending' ? t('kindLending') : t('kindVenue');
}

function PositionItem({ item, t }: { item: Item; t: PortfolioTranslate }) {
  const open = item.kind === 'pool' ? t('openPool') : item.kind === 'lending' ? t('openLending') : t('openVenue');
  return (
    <li data-position-kind={item.kind}>
      <Row
        name={kindLabel(item.kind, t)}
        sub={item.line}
        href={item.href ?? undefined}
        trailing={item.href ? <span className="app-label app-t2">{open}</span> : undefined}
        chevron={Boolean(item.href)}
      />
    </li>
  );
}
