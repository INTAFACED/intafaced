import { useMemo, type ReactNode, type Ref } from 'react';
import { Icon, IconKey, MetalCard, Meter, OnlyOn, Panel, PnlBars, Row, Rows, StatusWord, Tag } from '@intafaced/ui/app';
import { BANK_CARDS_LIST } from '@intafaced/contracts/bank-cards-procedures';
import type { VenueAccountSummary, VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { useSession } from '../../session';
import { useResource } from '../../../shared/resource';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { VerifyFirstNote } from '../../../shared/verify-first';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { shortAddress, useEmbeddedWalletAddress, usePostQuantumStatus, WALLET_SECTIONS } from '../../protocol';
import { venueApi } from '../../trade';
import type { VenueUp } from '../../trade';
import type { WalletRead } from './where-it-sits';
import type { whereCopy } from './where-it-sits-copy';
import type { PartnerRead, VenueRead } from './standing-data';
import { venueTotals } from './standing-data';
import { collateralPar, type ValuedPart } from './standing';
import { Shown } from './money-parts';
import { dec, isHiddenPath, marketName, num, str } from './deps';
import { deskHref } from './links';
import { levelWord, useLevel } from './WhereSide';
import { usePnlOverTime, useLotBook } from './pnl-source';
import { offsetMinutes } from './pnl-time-model';
import type { MoveStart } from '../move/MoveMoneySheet';

type T = ReturnType<typeof whereCopy.useCopy>['t'];
type Polled<D> = { data: D | null; failure: { message?: string } | null };

const DESK = '/trade/positions';
const DAY = 86_400_000;
const PNL_DAYS = 30;

function HeadLink({ href, onPress, label }: { href?: string; onPress?: () => void; label: string }) {
  if (href)
    return (
      <a className="app-iconkey" href={href} aria-label={label}>
        <Icon name="chev" small />
      </a>
    );
  return <IconKey icon="chev" label={label} onPress={onPress ?? (() => undefined)} />;
}

export function WalletCard({
  owner,
  read,
  valued,
  hidden,
  t,
}: {
  owner: string;
  read: Polled<WalletRead>;
  valued: ValuedPart | undefined;
  hidden: boolean;
  t: T;
}) {
  const made = useEmbeddedWalletAddress();
  const data = read.data;
  const passkey = made !== null && made.toLowerCase() === owner.toLowerCase();
  const label = (
    <span className="app-metal__k">
      {t('Card wallet')} {passkey ? <Tag>{t('Card passkey')}</Tag> : null}
    </span>
  );
  const corner = <span className="app-mono app-t2">{shortAddress(owner)}</span>;
  const href = isHiddenPath('/wallet') ? null : '/wallet';
  const card = (figure: string, foot?: ReactNode, unit?: string) => (
    <div data-testid="assets-wallet-card" data-address={owner}>
      {href ? (
        <a className="app-metal__link" href={href} aria-label={t('Card wallet open')}>
          <MetalCard label={label} corner={corner} figure={figure} unit={unit} hidden={hidden} foot={foot} />
        </a>
      ) : (
        <MetalCard label={label} corner={corner} figure={figure} unit={unit} hidden={hidden} foot={foot} />
      )}
    </div>
  );
  if (!data) return card(t('Reading'));
  if (!data.ok) return card(t('Card not known'), <span>{t('Card wallet read failed')}</span>);
  const value = valued?.valueUsd ?? null;
  const unread = data.unread.length > 0 ? <span>{t('Card unread', { tokens: data.unread.join(', ') })}</span> : null;
  if (data.rows.length === 0) return card(unread ? t('Card not known') : num.money('0'), unread ?? <span>{t('Card empty')}</span>);
  const foot = (
    <>
      {data.rows.slice(0, 3).map((row) => (
        <span key={row.token ?? row.symbol} data-asset={row.symbol}>
          {marketName(row.symbol)} <span className="app-num app-t1 app-mask">{hidden ? '••••' : num.coin(row.amount)}</span>
        </span>
      ))}
      {unread}
    </>
  );
  if (value !== null) return card(num.money(value), foot);
  const first = data.rows[0];
  return card(num.coin(first?.amount ?? '0'), foot, first ? marketName(first.symbol) : undefined);
}

export function ProtectionPanel({ owner, t }: { owner: string; t: T }) {
  const made = useEmbeddedWalletAddress();
  const pq = usePostQuantumStatus();
  const passkey = made !== null && made.toLowerCase() === owner.toLowerCase();
  const backup = isHiddenPath(WALLET_SECTIONS.embedded) ? null : WALLET_SECTIONS.embedded;
  const pqRoom = isHiddenPath('/uc/safe/post-quantum') ? undefined : '/uc/safe/post-quantum';
  const pqWord =
    pq.status === 'loading' ? (
      <span className="app-label app-t2">{t('Reading')}</span>
    ) : pq.status === 'failed' ? (
      <span className="app-label app-t2">{t('Pq unread')}</span>
    ) : !pq.data.available ? (
      <span className="app-label app-t2">{t('Pq not offered')}</span>
    ) : pq.data.account ? (
      <StatusWord tone="done">{t('Pq on')}</StatusWord>
    ) : (
      <StatusWord>{t('Pq off')}</StatusWord>
    );
  return (
    <OnlyOn on="laptop">
      <Panel label={t('Protection label')} testId="assets-protection">
        <Rows label={t('Protection label')}>
          {passkey && backup ? (
            <li>
              <Row
                size="one"
                lead={<Icon name="shield" small />}
                name={t('Backup row')}
                trailing={<span className="app-label app-t2">{t('Backup note')}</span>}
                href={backup}
                chevron
              />
            </li>
          ) : null}
          <li>
            <Row
              size="one"
              lead={<Icon name="lock" small />}
              name={t('Pq row')}
              trailing={pqWord}
              href={pqRoom}
              chevron={pqRoom !== undefined}
            />
          </li>
        </Rows>
      </Panel>
    </OnlyOn>
  );
}

function sharesOf(values: readonly bigint[]): number[] {
  const most = values.reduce((m, v) => (v < 0n ? (-v > m ? -v : m) : v > m ? v : m), 0n);
  return values.map((v) => (most === 0n ? 0 : Number((v * 10_000n) / most) / 10_000));
}

function ratioOf(part: bigint, whole: bigint): number {
  return Number((part * 10_000n) / whole) / 10_000;
}

function dayKey(at: number, offset: number): string {
  return new Date(at + offset * 60_000).toISOString().slice(0, 10);
}

export function PnlPanel({ hidden, t }: { hidden: boolean; t: T }) {
  const { timeZone } = usePreferences();
  const ask = useMemo(() => {
    const now = Date.now();
    const offset = offsetMinutes(timeZone, now);
    const local = now + offset * 60_000;
    const today = local - (((local % DAY) + DAY) % DAY) - offset * 60_000;
    return { from: new Date(today - (PNL_DAYS - 1) * DAY).toISOString(), utcOffsetMinutes: offset };
  }, [timeZone]);
  const over = usePnlOverTime(ask);
  const book = useLotBook('saved');
  if (isHiddenPath('/money/pnl')) return null;
  const days = (() => {
    if (over.status !== 'ready' || !over.data.byDay) return null;
    const byDay = new Map(over.data.byDay.map((row) => [row.key, row.usd]));
    const start = Date.parse(ask.from);
    const values = Array.from({ length: PNL_DAYS }, (_, i) => {
      const usd = byDay.get(dayKey(start + i * DAY, ask.utcOffsetMinutes));
      return (usd ? dec(usd) : null) ?? 0n;
    });
    return sharesOf(values);
  })();
  const sales =
    book.status === 'ready'
      ? book.data.sales.filter(
          (s) =>
            s.kind === 'sale' && s.realizedUsd !== null && Date.parse(s.disposedAt) >= Date.parse(ask.from) && /[1-9]/.test(s.realizedUsd),
        )
      : [];
  const ranked = [...sales].sort((a, b) => {
    const x = dec(a.realizedUsd) ?? 0n;
    const y = dec(b.realizedUsd) ?? 0n;
    return x === y ? 0 : x < y ? 1 : -1;
  });
  const best = ranked[0];
  const hardest = ranked.length > 1 ? ranked[ranked.length - 1] : undefined;
  const period = over.status === 'ready' ? over.data.periodUsd : null;
  const trend = period === null ? '' : period.startsWith('-') ? ' app-down' : /[1-9]/.test(period) ? ' app-gain' : '';
  const tradeRow = (name: string, sale: (typeof sales)[number]) => (
    <li>
      <Row
        size="one"
        name={name}
        sub={t('Trade sub', { market: marketName(sale.market ?? sale.assetId), day: stamp(sale.disposedAt, timeZone).split(',')[0] ?? '' })}
        trailing={
          <span className={`app-num${sale.realizedUsd?.startsWith('-') ? ' app-down' : ' app-gain'}`}>
            <Shown text={num.moneyChange(sale.realizedUsd)} hidden={hidden} />
          </span>
        }
      />
    </li>
  );
  return (
    <section data-testid="assets-pnl" aria-labelledby="assets-pnl-title">
      <Panel
        title={<span id="assets-pnl-title">{t('PnL row')}</span>}
        count={t('PnL days')}
        action={<HeadLink href="/money/pnl" label={t('PnL open')} />}
      >
        <div className="app-moneyacct">
          <div className={`app-moneyacct__fig app-num app-mask${trend}`} data-testid="assets-pnl-figure" data-usd={period ?? ''}>
            {over.status === 'loading' ? (
              t('Reading')
            ) : over.status === 'ready' ? (
              period === null ? (
                t('PnL not known')
              ) : !/[1-9]/.test(period) ? (
                t('PnL none')
              ) : (
                <Shown text={num.moneyChange(period)} hidden={hidden} />
              )
            ) : (
              t('PnL unread')
            )}
          </div>
          {days ? <PnlBars days={days} label={t('PnL bars')} /> : null}
          <OnlyOn on="laptop">
            <Rows label={t('PnL row')}>
              {best ? tradeRow(t('Best trade'), best) : null}
              {hardest ? tradeRow(t('Hardest trade'), hardest) : null}
              <li>
                <Row
                  size="one"
                  name={t('Every closed trade')}
                  trailing={<span className="app-door">{t('Open on the desk')}</span>}
                  href="/money/pnl"
                  chevron
                />
              </li>
            </Rows>
          </OnlyOn>
        </div>
      </Panel>
    </section>
  );
}

type Account = { summary: VenueAccountSummary | null; positions: readonly VenuePosition[] | null };

function useTradingAccount(owner: string | null) {
  const { api } = useSession();
  return useResource(
    async (signal): Promise<ApiResult<Account>> => {
      if (!owner) return authoredRefusal('aborted', { key: 'beforeDispatch' });
      const venue = venueApi(api);
      const [summary, positions] = await Promise.all([venue.accountSummary(owner, signal), venue.positions(owner, signal)]);
      return {
        ok: true,
        data: { summary: summary.ok ? summary.data.value : null, positions: positions.ok ? positions.data.value : null },
      };
    },
    `money-trading:${owner ?? ''}`,
  ).resource;
}

function sumOf(values: readonly string[]): string {
  return str(values.reduce((sum, v) => sum + (dec(v) ?? 0n), 0n));
}

export function TradingAccount({
  owner,
  venue,
  valued,
  status,
  hidden,
  t,
  headingRef,
}: {
  owner: string | null;
  venue: Polled<VenueRead> | null;
  valued: ValuedPart | undefined;
  status: VenueUp;
  hidden: boolean;
  t: T;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const account = useTradingAccount(owner);
  const data = venue?.data ?? null;
  const totals = data ? venueTotals(data) : null;
  const free = data ? (data.rows.find((r) => r.asset === totals?.asset) ?? data.rows.find((r) => /USDC/.test(r.asset))) : undefined;
  const desk = isHiddenPath(DESK) ? null : DESK;
  const deskHead = deskHref(null, false);
  const summary = account.status === 'ready' ? account.data.summary : null;
  const positions = account.status === 'ready' ? account.data.positions : null;
  const equity = summary ? dec(summary.equity) : null;
  const used = summary ? dec(summary.usedMargin) : null;
  const share = equity !== null && used !== null && equity > 0n ? ratioOf(used, equity) : null;
  const upnl = positions && positions.length > 0 ? sumOf(positions.map((p) => p.unrealisedPnl)) : null;
  const par = free ? collateralPar(free.asset) : null;
  const dollar = free ? par !== null || /^USD[CT]?$/.test(free.asset) : false;
  const freeText = free ? (dollar ? num.money(free.free) : `${num.coin(free.free)} ${free.asset}`) : null;
  return (
    <section data-testid="assets-trading" aria-labelledby="assets-trading-title">
      <Panel
        title={<span id="assets-trading-title">{t('Place trading')}</span>}
        headingRef={headingRef}
        count={
          <span className="app-only-l">
            {status.test && !/\bTEST\b/.test(status.venue.displayName)
              ? t('Venue count test', { venue: status.venue.displayName })
              : status.venue.displayName}
          </span>
        }
        action={deskHead ? <HeadLink href={deskHead} label={t('Open the desk')} /> : undefined}
      >
        <div className="app-moneyacct">
          <div className="app-moneyacct__fig app-num app-mask" data-testid="assets-trading-figure">
            {!owner ? (
              t('Trading connect')
            ) : !data ? (
              venue?.failure ? (
                t('Venue unread short')
              ) : (
                t('Reading')
              )
            ) : valued?.valueUsd ? (
              <Shown text={num.money(valued.valueUsd)} hidden={hidden} />
            ) : (
              t('Not valued')
            )}
          </div>
          {venue?.failure && !data ? (
            <p className="app-moneyacct__sub" data-testid="assets-trading-unread">
              {t('Venue read failed', { detail: venue.failure.message || t('Venue no reason') })}
            </p>
          ) : freeText !== null ? (
            <div className="app-moneyacct__sub">
              {t('Free to trade')} <Shown text={freeText} hidden={hidden} />
            </div>
          ) : null}
          <OnlyOn on="laptop">
            <Rows label={t('Place trading')}>
              <li>
                <Row
                  size="one"
                  name={
                    <>
                      {t('Margin used')}
                      <Meter share={share} label={t('Margin used')} />
                    </>
                  }
                  trailing={
                    summary && !/[1-9]/.test(summary.usedMargin) ? (
                      <span className="app-label app-t2">{t('None')}</span>
                    ) : summary ? (
                      <>
                        <span className="app-num">
                          <Shown text={num.money(summary.usedMargin)} hidden={hidden} />
                        </span>{' '}
                        <span className="app-label app-t3">{share === null ? '' : num.share(String(share))}</span>
                      </>
                    ) : (
                      <span className="app-label app-t2">{account.status === 'loading' ? t('Reading') : t('Not known')}</span>
                    )
                  }
                />
              </li>
              <li>
                <Row
                  size="one"
                  name={t('Unrealised')}
                  trailing={
                    positions === null ? (
                      <span className="app-label app-t2">{account.status === 'loading' ? t('Reading') : t('Not known')}</span>
                    ) : positions.length === 0 ? (
                      <span className="app-label app-t2">{t('None')}</span>
                    ) : (
                      <span className={`app-num${upnl?.startsWith('-') ? ' app-down' : upnl && /[1-9]/.test(upnl) ? ' app-gain' : ''}`}>
                        <Shown text={num.moneyChange(upnl ?? '0')} hidden={hidden} />
                      </span>
                    )
                  }
                />
              </li>
              {desk ? (
                <li>
                  <Row
                    size="one"
                    lead={<Icon name="desk" small />}
                    name={
                      positions === null
                        ? t('Positions')
                        : positions.length === 0
                          ? t('Positions none')
                          : t('Positions open', { count: positions.length })
                    }
                    trailing={<span className="app-door">{t('Open the desk')}</span>}
                    href={desk}
                    chevron
                  />
                </li>
              ) : null}
            </Rows>
          </OnlyOn>
        </div>
      </Panel>
    </section>
  );
}

function useCard(on: boolean) {
  const { api, userId } = useSession();
  return useResource(
    async (signal) => (on ? api.call(BANK_CARDS_LIST, { limit: 20 }, { signal }) : authoredRefusal('aborted', { key: 'beforeDispatch' })),
    `money-card:${userId ?? ''}:${on ? 'on' : 'off'}`,
  ).resource;
}

export function SpendingAccount({
  read,
  valued,
  hidden,
  t,
  onMove,
  onOpen,
}: {
  read: Exclude<PartnerRead, { state: 'none' }>;
  valued: ValuedPart | undefined;
  hidden: boolean;
  t: T;
  onMove: (tab: MoveStart) => void;
  onOpen: () => void;
}) {
  const cards = useCard(read.state === 'read');
  const card =
    cards.status === 'ready' ? (cards.data.find((c) => c.status === 'active') ?? cards.data.find((c) => c.status !== 'closed')) : undefined;
  return (
    <section data-testid="assets-spending" aria-labelledby="assets-spending-title">
      <Panel
        title={<span id="assets-spending-title">{t('Place spending')}</span>}
        count={read.state === 'read' && read.label ? <span className="app-only-l">{read.label}</span> : undefined}
        action={<HeadLink onPress={onOpen} label={t('Spending open')} />}
      >
        <div className="app-moneyacct">
          <div className="app-moneyacct__fig app-num app-mask">
            {read.state === 'reading' ? (
              t('Reading')
            ) : read.state === 'unread' ? (
              read.verify ? (
                t('Verify first short')
              ) : (
                t('Partner unread short')
              )
            ) : valued?.valueUsd ? (
              <Shown text={num.money(valued.valueUsd)} hidden={hidden} />
            ) : (
              t('Not valued')
            )}
          </div>
          {read.state === 'unread' && read.verify ? (
            <div className="app-moneyacct__sub" data-testid="partner-verify-first">
              <VerifyFirstNote />
            </div>
          ) : null}
          {read.state === 'read' ? (
            <div className="app-moneyacct__sub" data-testid="assets-spending-card">
              {card ? (
                <>
                  {t('Card label')} <span className="app-t1">{t('Card ending', { tail: card.panTail })}</span>
                </>
              ) : cards.status === 'ready' ? (
                t('No card')
              ) : cards.status === 'failed' ? (
                t('Card read failed')
              ) : null}
            </div>
          ) : null}
          <OnlyOn on="laptop">
            <SpendingRows t={t} onMove={onMove} />
          </OnlyOn>
        </div>
      </Panel>
    </section>
  );
}

function LevelWord({ t, plain = false }: { t: T; plain?: boolean }) {
  const level = useLevel();
  if (level.status !== 'ready')
    return <span className="app-label app-t2">{level.status === 'loading' ? t('Reading') : t('Not known')}</span>;
  const word = t('Level word', { level: levelWord(level.data, t) });
  return plain ? (
    <span className="app-label app-t2" data-testid="assets-level-word" data-tier={level.data.tier}>
      {word}
    </span>
  ) : (
    <span data-testid="assets-level-word" data-tier={level.data.tier}>
      <StatusWord tone={level.data.tier === 'none' ? 'plain' : 'done'}>{word}</StatusWord>
    </span>
  );
}

function SpendingRows({ t, onMove }: { t: T; onMove: (tab: MoveStart) => void }) {
  return (
    <Rows label={t('Place spending')}>
      <li>
        <Row
          size="one"
          lead={<Icon name="pay" small />}
          name={t('Pay yourself row')}
          trailing={<span className="app-label app-t2">{t('Pay yourself note')}</span>}
          onPress={() => onMove('pay')}
          chevron
        />
      </li>
      <MoreRows t={t} />
    </Rows>
  );
}

function MoreRows({ t, plain = false }: { t: T; plain?: boolean }) {
  return (
    <>
      {isHiddenPath('/verification') ? null : (
        <li>
          <Row
            size="one"
            lead={<Icon name="people" small />}
            name={t('Verification row')}
            trailing={<LevelWord t={t} plain={plain} />}
            href="/verification"
            chevron
          />
        </li>
      )}
      {isHiddenPath('/p2p') ? null : (
        <li>
          <Row size="one" lead={<Icon name="swap" small />} name={t('P2P row')} href="/p2p" chevron />
        </li>
      )}
    </>
  );
}

export function MoreInMoney({ t }: { t: T }) {
  if (isHiddenPath('/verification') && isHiddenPath('/p2p')) return null;
  return (
    <OnlyOn on="phone">
      <Panel label={t('More label')}>
        <Rows label={t('More label')}>
          <MoreRows t={t} plain />
        </Rows>
      </Panel>
    </OnlyOn>
  );
}
