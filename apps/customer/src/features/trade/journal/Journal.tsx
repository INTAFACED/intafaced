import { useMemo, useState, type ReactNode } from 'react';
import { dates } from '../../../data';
import { Button } from '@intafaced/ui/lit';
import {
  TRADE_JOURNAL_CLOSED_TRADES,
  TRADE_JOURNAL_MAX_DAYS,
  TRADE_JOURNAL_MAX_TRADES,
  TRADE_JOURNAL_NOT_SIGNED,
  type JournalTrade,
  type TradeJournal,
} from '@intafaced/contracts/trade-journal-procedures';
import { ScrollTable, Waiting } from '../../more';
import { useApi } from '../../session';
import { TabList, usePolled } from '../../protocol';
import { displayAmount } from '../../../shared/money';
import { isVerifyFirst } from '../../../shared/api';
import { VerifyFirstNote } from '../../../shared/verify-first';
import { JOURNAL_POLL_MS } from '../venue/poll';
import { useAsOfText } from '../venue/VenueKit';
import { journalCopy } from './journal-copy';
import { equityOf, equityPlaces, feesOf, minusOneRLessFees, tradePrice, type EquityPoint } from './journal-model';
import { JournalTrades, tradeFromPath } from './JournalTrades';
import { TradeReplay } from './TradeReplay';
import { JournalCoach } from './JournalCoach';
import { deskName } from '../venue/desk-name';
import { useAlikeNames } from '../venue/live-listing';

type View = 'trades' | 'equity' | 'coach';
const VIEWS: readonly View[] = ['trades', 'equity', 'coach'];
const DAY_MS = 86_400_000;
const READ_DAYS = TRADE_JOURNAL_MAX_DAYS - 1;

/** External: How the records room lays the journal out: one read shared with its own figures, and the chosen trade in its side pane. */
export type JournalLayout = { readonly read: JournalRead; readonly side: HTMLElement | null };

export function JournalView({ owner, path, records }: { owner: string; path: string; records?: JournalLayout }) {
  useAlikeNames();
  const params = new URL(path, 'http://journal.invalid').searchParams;
  const first: View = VIEWS.find((v) => v !== 'trades' && v === params.get('view')) ?? 'trades';
  const replay = params.get('replay');
  if (replay) return <TradeReplay owner={owner} tradeId={replay} />;
  return records ? (
    <Journal owner={owner} first={first} picked={tradeFromPath(path)} read={records.read} side={records.side} wide />
  ) : (
    <ReadJournal owner={owner} first={first} picked={tradeFromPath(path)} />
  );
}

export function useJournalRead(owner: string) {
  const api = useApi();
  const [since] = useState(() => new Date(Date.now() - READ_DAYS * DAY_MS).toISOString());
  return usePolled<TradeJournal>(
    (signal) => api.call(TRADE_JOURNAL_CLOSED_TRADES, { owner, since, limit: TRADE_JOURNAL_MAX_TRADES }, { signal }),
    `journal:${owner}:${since}`,
    JOURNAL_POLL_MS,
  );
}
export type JournalRead = ReturnType<typeof useJournalRead>;

function ReadJournal({ owner, first, picked }: { owner: string; first: View; picked: string | null }) {
  const read = useJournalRead(owner);
  return <Journal owner={owner} first={first} picked={picked} read={read} side={null} />;
}

function Journal({
  owner,
  first,
  picked,
  read,
  side,
  wide = false,
}: {
  owner: string;
  first: View;
  picked: string | null;
  read: JournalRead;
  side: HTMLElement | null;
  wide?: boolean;
}) {
  const { t } = journalCopy.useCopy();
  const asOfText = useAsOfText();
  const [view, setView] = useState<View>(first);
  const [shown, setShown] = useState(picked);
  if (picked !== shown) {
    setShown(picked);
    if (picked) setView('trades');
  }
  const journal = read.data;
  const unsigned = read.failure?.code === TRADE_JOURNAL_NOT_SIGNED;
  const choose = (next: View) => {
    setView(next);
    const url = new URL(location.href);
    if (next !== 'trades') url.searchParams.set('view', next);
    else url.searchParams.delete('view');
    history.replaceState(history.state, '', url);
  };
  return (
    <TabList
      label={t('tabsLabel')}
      tabs={[
        { id: 'trades', label: t('tabTrades') },
        { id: 'equity', label: t('tabEquity') },
        { id: 'coach', label: t('tabCoach') },
      ]}
      value={view}
      onChange={choose}
    >
      {unsigned && !journal ? (
        <p className="lt-hint" data-testid="journal-none">
          {t('notSigned')}
        </p>
      ) : read.failure && isVerifyFirst(read.failure) ? (
        <VerifyFirstNote code={read.failure.code ?? undefined} />
      ) : read.failure ? (
        <p className="lt-hint" role="alert" data-testid="journal-refused">
          {t('refused', { detail: read.failure.message })}
        </p>
      ) : null}
      {!journal ? (
        read.failure ? null : (
          <Waiting label={t('loading')} />
        )
      ) : journal.trades.length === 0 ? (
        <p className="lt-hint" data-testid="journal-none">
          {t('none')}
        </p>
      ) : view === 'trades' ? (
        <JournalTrades journal={journal} picked={picked} side={side} wide={wide} />
      ) : (
        <Wide on={wide}>{view === 'equity' ? <Equity journal={journal} /> : <JournalCoach owner={owner} journal={journal} />}</Wide>
      )}
      {journal ? (
        <p className="lt-hint" data-testid="journal-as-of">
          {journal.venue.name} · {asOfText(journal.asOf)}
        </p>
      ) : null}
    </TabList>
  );
}

const Wide = ({ on, children }: { on: boolean; children: ReactNode }) => (on ? <div className="rec-body">{children}</div> : children);

const when = (iso: string) => dates.stamp(iso, undefined, Date.now(), true);

function money(value: string, asset: string) {
  return `${displayAmount(value)} ${asset}`;
}

const LINES = {
  made: { tone: 'neutral', stroke: {} },
  rules: { tone: 'up', stroke: { strokeDasharray: '0 6', strokeLinecap: 'round' } },
} as const;

function LineKey({ line, name }: { line: keyof typeof LINES; name: string }) {
  return (
    <span className="lt-chart-key" data-key={line}>
      <span className="lt-chart" data-tone={LINES[line].tone}>
        <svg className="lt-line-sample" aria-hidden="true">
          <line className="lt-chart-line" x1="2" x2="30" y1="50%" y2="50%" {...LINES[line].stroke} />
        </svg>
      </span>
      <span data-testid={`equity-legend-${line}`}>{name}</span>
    </span>
  );
}

function Equity({ journal }: { journal: TradeJournal }) {
  const { t } = journalCopy.useCopy();
  const equity = useMemo(() => equityOf(journal), [journal]);
  const places = useMemo(() => equityPlaces(equity.points), [equity]);
  const [open, setOpen] = useState<string | null>(null);
  const asset = journal.trades[0]?.feeAsset ?? '';
  const usd = (value: string) => money(value, asset);
  const point = equity.points.find((p) => p.trade.tradeId === open) ?? null;
  const line = (ps: readonly { x: number; y: number }[]) => ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  return (
    <section className="lt-stack" aria-labelledby="journal-equity" data-testid="journal-equity">
      <h2 id="journal-equity">{t('equityTitle')}</h2>
      <p className="lt-hint">{t('explain')}</p>
      <figure className="lt-chart lt-timeline">
        <figcaption data-keys>
          <LineKey line="made" name={t('lineMade')} />
          <LineKey line="rules" name={t('lineRules')} />
        </figcaption>
        <div className="lt-timeline-plot" data-testid="equity-chart">
          <svg
            viewBox={`0 0 ${places.width} ${places.height}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={t('chartLabel')}
            data-points={equity.points.length}
          >
            <line
              className="lt-timeline-zero"
              x1="0"
              x2={places.width}
              y1={places.zeroY}
              y2={places.zeroY}
              vectorEffect="non-scaling-stroke"
            />
            <g className="lt-chart" data-tone={LINES.made.tone} data-line="made">
              <polyline className="lt-chart-line" points={line(places.made)} vectorEffect="non-scaling-stroke" {...LINES.made.stroke} />
            </g>
            <g className="lt-chart" data-tone={LINES.rules.tone} data-line="rules">
              <polyline className="lt-chart-line" points={line(places.rules)} vectorEffect="non-scaling-stroke" {...LINES.rules.stroke} />
            </g>
            {equity.points.map((p, i) => (
              <g key={p.trade.tradeId} className="lt-chart" data-tone="neutral">
                <line
                  className="lt-chart-line lt-timeline-dot"
                  x1={places.made[i]!.x}
                  x2={places.made[i]!.x}
                  y1={places.made[i]!.y}
                  y2={places.made[i]!.y}
                  vectorEffect="non-scaling-stroke"
                  data-point={p.trade.tradeId}
                  onClick={() => setOpen(p.trade.tradeId)}
                />
              </g>
            ))}
          </svg>
        </div>
      </figure>
      <dl className="lt-stack" data-testid="equity-ends">
        <div data-testid="equity-end-made" data-amount={equity.made}>
          {t('endMade', { amount: usd(equity.made) })}
        </div>
        <div data-testid="equity-end-rules" data-amount={equity.rules}>
          {t('endRules', { amount: usd(equity.rules) })}
        </div>
        <div data-testid="equity-gap" data-amount={equity.gap}>
          <strong>{t('gap', { amount: usd(equity.gap) })}</strong>
          <p className="lt-hint">{t('gapExplain', { count: String(equity.points.length) })}</p>
          {equity.left > 0 ? (
            <p className="lt-hint" data-testid="equity-left">
              {t('equityLeft', { count: String(equity.left) })}
            </p>
          ) : null}
        </div>
      </dl>
      <ScrollTable label={t('pointsTitle')} headers={[t('hClosed'), t('hMarket'), t('hMade'), t('hRules'), t('hCounts'), '']}>
        {equity.points.map((p) => (
          <tr key={p.trade.tradeId} data-point={p.trade.tradeId} data-verdict={p.trade.rules.verdict}>
            <td>{when(p.at)}</td>
            <td>{deskName(p.trade.symbol)}</td>
            <td>{usd(p.made)}</td>
            <td>{usd(p.rules)}</td>
            <td>{t(`v_${p.trade.rules.verdict}`)}</td>
            <td>
              <Button tone="secondary" onClick={() => setOpen(p.trade.tradeId)}>
                {t('open')}
              </Button>
            </td>
          </tr>
        ))}
      </ScrollTable>
      {point ? <PointDetail point={point} onClose={() => setOpen(null)} /> : null}
    </section>
  );
}

function PointDetail({ point, onClose }: { point: EquityPoint; onClose: () => void }) {
  const { t } = journalCopy.useCopy();
  const trade: JournalTrade = point.trade;
  const r = trade.rules;
  const a = (v: string | null) => (v === null ? t('none_') : money(v, trade.feeAsset));
  const price = (v: string | null) => (v === null ? t('none_') : displayAmount(v));
  const args = {
    net: a(trade.netPnl),
    rules: a(r.netPnl),
    oneR: r.oneR === null ? t('none_') : displayAmount(r.oneR),
    fees: displayAmount(feesOf(trade)),
    stop: price(trade.plannedStop),
    widened: price(r.widenedStop),
    loss: r.dailyLoss ? money(r.dailyLoss.loss, r.dailyLoss.asset) : t('none_'),
    limit: r.dailyLoss ? money(r.dailyLoss.limit, r.dailyLoss.asset) : t('none_'),
    warned: r.dailyLoss ? when(r.dailyLoss.warnedAt) : t('none_'),
    minutes: r.coolDown ? String(r.coolDown.minutes) : t('none_'),
    lossAt: r.coolDown ? when(r.coolDown.lossAt) : t('none_'),
    cooledWarned: r.coolDown ? when(r.coolDown.warnedAt) : t('none_'),
  };
  const figures: [string, string, string][] = [
    ['entry', t('fEntry'), displayAmount(tradePrice(trade.entryPrice, trade))],
    ['exit', t('fExit'), displayAmount(tradePrice(trade.exitPrice, trade))],
    ['size', t('fSize'), price(trade.size)],
    ['first-stop', t('fFirstStop'), price(trade.plannedStop)],
    ...(r.widenedStop !== null ? ([['widened', t('fWidened'), price(r.widenedStop)]] as [string, string, string][]) : []),
    ['one-r', t('fOneR'), r.oneR === null ? t('none_') : a(r.oneR)],
    ['fees', t('fFees'), a(feesOf(trade))],
    ['net', t('fNet'), a(trade.netPnl)],
    ['rules', t('fRules'), a(r.netPnl)],
    ...(r.dailyLoss
      ? ([
          ['limit', t('fLimit'), args.limit],
          ['loss', t('fLoss'), args.loss],
        ] as [string, string, string][])
      : []),
    ...(r.coolDown
      ? ([
          ['cool-down', t('fCoolDown'), t('fCoolDownMinutes', { minutes: r.coolDown.minutes })],
          ['loss-at', t('fLossAt'), args.lossAt],
        ] as [string, string, string][])
      : []),
  ];
  const worked = minusOneRLessFees(trade);
  return (
    <article
      className="lt-stack"
      aria-labelledby="journal-point"
      data-testid="equity-point"
      data-trade={trade.tradeId}
      data-verdict={r.verdict}
    >
      <h3 id="journal-point">
        {t('pointTitle', {
          market: deskName(trade.symbol),
          side: trade.side === 'long' ? t('long') : t('short'),
          closed: when(trade.closedAt),
        })}
      </h3>
      <p data-testid="equity-point-verdict">
        <strong>{t(`v_${r.verdict}`)}</strong>
      </p>
      <p data-testid="equity-point-why" data-worked={worked ?? undefined}>
        {t(`why_${r.verdict}`, args)}
      </p>
      <dl className="lt-stack" data-testid="equity-point-figures">
        {figures.map(([key, label, value]) => (
          <div key={key} data-figure={key}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="lt-actions">
        <Button tone="secondary" onClick={onClose}>
          {t('close')}
        </Button>
      </div>
    </article>
  );
}
