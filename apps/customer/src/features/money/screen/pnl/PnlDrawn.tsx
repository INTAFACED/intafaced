import { Fragment, type ReactNode } from 'react';
import { Coin, Opens, Door, EmptyPreview, Icon, Key, Lines, OnlyOn, Row, Rows, TableMark, Col } from '@intafaced/ui/app';
import { dec, decOrNull, ratio } from '../../../../data/decimal';
import { splitNumber } from '../../../../data/figures';
import { usePreferences } from '../../../../shared/preferences';
import { moneyCopy } from '../copy';
import { marketCoin, marketName, num, sharedNames, venueNote } from '../deps';
import { LOT_METHODS, type AssetPnl, type LotBookSale } from '../pnl-model';
import type { PerpClosed, PerpOpen } from '../pnl-perps';
import { Amount, Card, MASK, TableBox, changeWord, dayText, trendOf } from './parts';
import { METHOD_SUB, METHOD_WORD, REASON_COPY } from './words';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const CLOSED_SHOWN = 6;

const base = (symbol: string) => marketCoin(symbol);
const deskHref = (symbol: string) => `/trade/perps?symbol=${encodeURIComponent(symbol)}`;
const lotsHref = (asset: string) => `/money/pnl?asset=${encodeURIComponent(asset)}`;
const trendWord = (value: string | null) =>
  value === null ? undefined : value.startsWith('-') ? 'loss' : /[1-9]/.test(value) ? 'gain' : 'flat';
const priceOf = (a: AssetPnl) => {
  const value = dec(a.valueUsd);
  const qty = dec(a.knownQty);
  return value === null || qty === null || qty === 0n ? null : decOrNull(ratio(value, qty));
};

const parts = (words: string): ReactNode =>
  words.split(/(?<=[·,]) /).map((part, i) => (
    <Fragment key={i}>
      {i > 0 ? ' ' : null}
      <span className="app-pnl-part">{part}</span>
    </Fragment>
  ));

interface OpenRow {
  key: string;
  marks: Record<string, string | undefined>;
  href: string;
  coin: string;
  name: string;
  note: string;
  kind: string;
  qty: string;
  average: string | null;
  cost: string | null;
  canEnterCost: boolean;
  counted: boolean;
  why: string | null;
  price: string | null;
  result: string | null;
  share: string | null;
}

function openRows(assets: readonly AssetPnl[], perps: readonly PerpOpen[], enterable: ReadonlySet<string>, { t }: Copy): OpenRow[] {
  const shared = sharedNames(perps.map((p) => p.symbol));
  const twice = new Set(assets.map((a) => a.asset).filter((asset, i, all) => all.indexOf(asset) !== i));
  return [
    ...perps.map((p) => ({
      key: p.symbol,
      marks: { 'data-perp': p.symbol, 'data-side': p.side },
      href: deskHref(p.symbol),
      coin: marketCoin(p.symbol),
      name: marketName(p.symbol),
      note: venueNote(p.symbol, shared),
      kind: t(p.side === 'long' ? 'Perp long' : 'Perp short', { times: p.times }),
      qty: `${num.coin(p.size)} ${base(p.symbol)}`,
      average: p.entryPrice,
      cost: p.costUsd,
      canEnterCost: false,
      counted: true,
      why: null,
      price: p.markPrice,
      result: p.unrealisedUsd,
      share: p.ratio,
    })),
    ...assets.map((a) => ({
      key: `${a.venueAccount ?? 'main'}:${a.asset}`,
      marks: { 'data-asset': a.asset, 'data-venue': a.venueAccount },
      href: lotsHref(a.asset),
      coin: a.asset,
      name: a.asset,
      note: twice.has(a.asset) && a.venueAccount !== undefined ? t('In your venue account') : '',
      kind: t('Coin kind'),
      qty: `${num.coin(a.knownQty)} ${a.asset}`,
      average: a.avgPriceUsd,
      cost: a.costUsd,
      canEnterCost: enterable.has(a.asset),
      counted: a.reason !== 'not_counted',
      why: a.reason == null || a.reason === 'cost_unknown' ? null : t(REASON_COPY[a.reason]),
      price: priceOf(a),
      result: a.unrealisedUsd,
      share: a.unrealisedRatio,
    })),
  ];
}

export function OpenCard({
  assets,
  perps,
  enterable,
  unrealised,
  hidden,
  copy,
}: {
  assets: readonly AssetPnl[];
  perps: readonly PerpOpen[];
  enterable: ReadonlySet<string>;
  unrealised: string | null;
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  const rows = openRows(assets, perps, enterable, copy);
  const missing = [...new Set(rows.filter((r) => r.canEnterCost).map((r) => r.name))];
  const mask = (text: string) => (hidden ? MASK : text);
  return (
    <div className="app-c8">
      <Card
        label={t('Open positions')}
        title={t('Open')}
        count={
          <>
            {rows.length}
            {rows.length > 0 ? <span className="app-only-p">, {t('Cost in USDC')}</span> : null}
          </>
        }
        action={
          <span className="app-pnl-headend">
            {rows.length > 0 ? (
              <span className="app-label app-t2 app-only-l">
                {t('Unrealised')}{' '}
                <span className={`app-num${trendOf(unrealised)}`}>
                  {unrealised === null ? t('Unknown') : <Amount value={num.moneyChange(unrealised)} hidden={hidden} />}
                </span>
              </span>
            ) : null}
            <Door href="/trade">{t('Open on the desk')}</Door>
          </span>
        }
      >
        {rows.length === 0 ? <p className="app-pline">{t('Nothing open')}</p> : null}
        {rows.length > 0 ? (
          <>
            <OnlyOn on="phone">
              <Rows label={t('Open')}>
                {rows.map((r) => (
                  <li key={r.key}>
                    <Row
                      href={r.href}
                      lead={<Coin asset={r.coin} />}
                      name={
                        r.kind === t('Coin kind') ? (
                          r.name
                        ) : (
                          <>
                            {r.name} <span className="app-pnl-side">{r.kind}</span>
                          </>
                        )
                      }
                      sub={parts(
                        `${r.note}${mask(
                          r.average === null || r.cost === null
                            ? t(r.counted ? 'Coin row sub unknown' : 'Coin row sub not counted', { qty: r.qty })
                            : t('Coin row sub', { qty: r.qty, avg: num.price(r.average), cost: num.cents(r.cost) }),
                        )}`,
                      )}
                      value={r.result === null ? <span className="app-t2">{r.why ?? t('Unknown')}</span> : mask(num.moneyChange(r.result))}
                      trend={trendWord(r.result)}
                      note={
                        r.result === null ? (
                          r.canEnterCost ? (
                            <span className="app-t2">{t('Enter cost')}</span>
                          ) : undefined
                        ) : r.share === null ? undefined : (
                          mask(changeWord(r.share))
                        )
                      }
                      noteTrend={trendWord(r.result)}
                    />
                  </li>
                ))}
              </Rows>
            </OnlyOn>
            <OnlyOn on="laptop">
              <TableBox>
                <table data-testid="money-table" className="app-table app-pnl-open">
                  <thead>
                    <tr>
                      <th scope="col" className="app-table__l">
                        {t('Asset head')}
                      </th>
                      <th scope="col" className="app-table__l">
                        {t('Kind head')}
                      </th>
                      <th scope="col">{t('Quantity')}</th>
                      <th scope="col">{t('Average price')}</th>
                      <th scope="col">{t('Cost in USDC, fee inside')}</th>
                      <th scope="col">{t('Price')}</th>
                      <th scope="col">{t('Unrealised')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.key} {...r.marks}>
                        <th scope="row">
                          <a className="app-pnl-desk" href={r.href}>
                            <TableMark mark={<Coin asset={r.coin} />}>
                              {r.name}
                              {r.note === '' ? null : <span className="app-t2">{r.note}</span>}
                            </TableMark>
                          </a>
                        </th>
                        <td className="app-table__l" data-col="kind">
                          <span className="app-pnl-kind">{r.kind}</span>
                        </td>
                        <td className="app-num" data-col="qty">
                          <Amount value={r.qty} hidden={hidden} />
                        </td>
                        <td className="app-num" data-col="average">
                          {r.average === null ? (
                            <span className="app-t2">{t('Unknown')}</span>
                          ) : (
                            <Amount value={num.price(r.average)} hidden={hidden} />
                          )}
                        </td>
                        <td className="app-num" data-col="cost">
                          {r.cost !== null ? (
                            <Amount value={num.cents(r.cost)} hidden={hidden} />
                          ) : r.canEnterCost ? (
                            <a className="app-pnl-desk app-label app-t2" href={r.href}>
                              {t('Enter cost')}
                            </a>
                          ) : (
                            <span className="app-t2">{t(r.counted ? 'Unknown' : 'Not counted')}</span>
                          )}
                        </td>
                        <td className="app-num" data-col="price">
                          {r.price === null ? <span className="app-t2">{t('Unknown')}</span> : num.price(r.price)}
                        </td>
                        <td className="app-num" data-col="unrealised">
                          {r.result === null ? (
                            <span className="app-t2">{r.why ?? t('Unknown, not zero')}</span>
                          ) : (
                            <>
                              <span className={trendOf(r.result).trim()}>
                                <Amount value={num.moneyChange(r.result)} hidden={hidden} />
                              </span>{' '}
                              {r.share !== null && !hidden ? (
                                <span className={`app-label${trendOf(r.result)}`}>{changeWord(r.share)}</span>
                              ) : null}
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableBox>
            </OnlyOn>
          </>
        ) : null}
        {missing.length > 0 ? <p className="app-pline">{t('Arrived with no cost', { assets: missing.join(', ') })}</p> : null}
      </Card>
    </div>
  );
}

export function ClosedRows({
  sales,
  perps,
  shown,
  hidden,
  copy,
}: {
  sales: readonly LotBookSale[];
  perps: readonly PerpClosed[];
  shown?: number;
  hidden: boolean;
  copy: Copy;
}) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const mask = (value: string) => (hidden ? MASK : value);
  const shared = sharedNames(perps.map((each) => each.symbol));
  const sub = (at: string, proceeds: string | null, cost: string | null) =>
    proceeds === null || cost === null
      ? t('Closed sub unknown', { day: dayText(at, timeZone) })
      : t('Closed sub', { day: dayText(at, timeZone), proceeds: mask(num.cents(proceeds)), cost: mask(num.cents(cost)) });
  const rows = [
    ...perps.map((c) => ({
      key: c.id,
      at: c.at,
      href: deskHref(c.symbol),
      icon: 'trade' as const,
      name: `${t(c.side === 'long' ? 'Perp closed long' : 'Perp closed short', { symbol: marketName(c.symbol) })}`,
      sub: `${venueNote(c.symbol, shared)}${sub(c.at, c.proceedsUsd, c.costUsd)}`,
      result: c.realisedUsd as string | null,
    })),
    ...sales.map((sale) => ({
      key: `${sale.txId}:${sale.assetId}`,
      at: sale.disposedAt,
      href: lotsHref(sale.assetId),
      icon: 'out' as const,
      name: t(sale.kind === 'moved_out' ? 'Moved out row' : 'Sale row', { asset: sale.assetId, qty: mask(num.coin(sale.qty)) }),
      sub: sub(sale.disposedAt, sale.proceedsUsd, sale.costUsd),
      result: sale.realizedUsd as string | null,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, shown);
  return (
    <Rows label={t('Closed')}>
      {rows.map((r) => (
        <li key={r.key}>
          <Row
            href={r.href}
            lead={<Icon name={r.icon} small />}
            name={r.name}
            sub={parts(r.sub)}
            value={r.result === null ? <span className="app-t2">{t('Unknown')}</span> : mask(num.moneyChange(r.result))}
            trend={trendWord(r.result)}
            note={<span className="app-t2">{t('Realised')}</span>}
          />
        </li>
      ))}
    </Rows>
  );
}

export function ClosedCard({
  sales,
  perps,
  realised,
  hidden,
  onAll,
  copy,
}: {
  sales: readonly LotBookSale[];
  perps: readonly PerpClosed[];
  realised: string | null;
  hidden: boolean;
  onAll: () => void;
  copy: Copy;
}) {
  const { t } = copy;
  const count = sales.length + perps.length;
  return (
    <div className="app-c4">
      <Card
        label={t('Closed')}
        count={count === 0 ? 0 : t('Closed count', { count: String(count) })}
        action={
          <Opens sheet="closed" onPress={onAll}>
            {t('Realised')}{' '}
            <span className={`app-num${trendOf(realised)}`}>
              {realised === null ? t('Unknown') : <Amount value={num.moneyChange(realised)} hidden={hidden} />}
            </span>
          </Opens>
        }
      >
        {count === 0 ? (
          <p className="app-pline">{t('No sales drawn')}</p>
        ) : (
          <ClosedRows sales={sales} perps={perps} shown={CLOSED_SHOWN} hidden={hidden} copy={copy} />
        )}
      </Card>
    </div>
  );
}

const GHOST_COINS = ['BTC', 'ETH', 'SOL'] as const;
const GHOST_ZERO = 62;
const GHOST_BARS = [
  2, 27, 22, 57, 24, 62, -25, 38, 50, 7, 51, 46, -37, -9, 56, -7, -33, 15, 58, -16, -27, -21, 20, -20, 26, -24, 36, 57, 46, 23,
] as const;
const GHOST_CLOSED = [
  { symbol: 'BTC-PERP', side: 'Perp closed long' },
  { symbol: 'SOL-PERP', side: 'Perp closed long' },
  { symbol: 'ETH-PERP', side: 'Perp closed short' },
] as const;

export function EmptyPage({ copy, side }: { copy: Copy; side?: ReactNode }) {
  const { t } = copy;
  const zero = splitNumber(num.money('0'));
  const step = (href: string, icon: 'deposit' | 'trade', name: string, sub: string, door: string): ReactNode => (
    <li>
      <Row
        size="card"
        href={href}
        lead={<Icon name={icon} small />}
        name={name}
        sub={sub}
        trailing={
          <span className="app-door">
            {door}
            <Icon name="chev" small />
          </span>
        }
      />
    </li>
  );
  return (
    <>
      <Col span={8} stack="col">
        <section className="app-panel" aria-label={t('Profit and loss')}>
          <div data-testid="money-state" data-kind="empty">
            <EmptyPreview
              preview={
                <div className="app-pnl-ghost">
                  <span className="app-hero app-num">
                    {zero.whole}
                    <span className="app-hero__cents">{zero.cents}</span>
                  </span>
                  <svg className="app-pnl-ghostbars" viewBox="0 0 300 100" preserveAspectRatio="none">
                    {GHOST_BARS.map((bar, i) => (
                      <rect key={i} x={i * 10 + 1} y={GHOST_ZERO - Math.max(bar, 0)} width="9" height={Math.abs(bar)} />
                    ))}
                  </svg>
                </div>
              }
              words={t('No trades to measure yet')}
              action={
                <Key variant="lime" href="/trade">
                  <Icon name="trade" small />
                  {t('Place a trade')}
                </Key>
              }
            />
          </div>
        </section>
        <Card label={t('Open')}>
          <EmptyPreview
            preview={
              <Rows>
                {GHOST_COINS.map((coin) => (
                  <li key={coin}>
                    <Row
                      lead={<Coin asset={coin} />}
                      name={coin}
                      sub={t('Coin row sub', { qty: `${num.coin('0')} ${coin}`, avg: num.price('0'), cost: num.cents('0') })}
                      value={num.money('0')}
                      note={num.share('0')}
                    />
                  </li>
                ))}
              </Rows>
            }
            words={t('Open ghost')}
          />
        </Card>
        <OnlyOn on="laptop">
          <Card label={t('Closed')}>
            <EmptyPreview
              preview={
                <Rows>
                  {GHOST_CLOSED.map((g) => (
                    <li key={g.symbol}>
                      <Row name={t(g.side, { symbol: g.symbol })} sub={t('Realised')} value={num.money('0')} />
                    </li>
                  ))}
                </Rows>
              }
              words={t('Closed ghost')}
            />
          </Card>
        </OnlyOn>
      </Col>
      <Col span={4} stack="col">
        <Card label={t('How it is measured')}>
          <Lines
            lines={[
              { label: t('Measured fees'), value: t('Measured fees how') },
              { label: t('Measured unknown'), value: t('Measured unknown how') },
              { label: t('Measured result'), value: <span data-indicator="true">{t('Pnl indicator tag')}</span> },
            ]}
          />
        </Card>
        <Card label={t('Method')} count={t('Method until changed')}>
          <Rows label={t('Matching method')}>
            {LOT_METHODS.map((m) => (
              <li key={m}>
                <Row name={t(METHOD_WORD[m])} sub={t(METHOD_SUB[m])} />
              </li>
            ))}
          </Rows>
        </Card>
        {side}
        <Card label={t('Next')} count={t('Next count')}>
          <Rows label={t('Next')}>
            {step('/wallet/venue', 'deposit', t('Next deposit'), t('Next deposit sub'), t('Deposit'))}
            {step('/trade', 'trade', t('Next trade'), t('Next trade sub'), t('Open the desk'))}
          </Rows>
        </Card>
      </Col>
    </>
  );
}
