import { useState, type ReactNode } from 'react';
import {
  Coin,
  Col,
  Door,
  Figures,
  GainBars,
  Grid,
  Held,
  Icon,
  IconKey,
  Ident,
  Key,
  Lines,
  Note,
  Notice,
  OnlyOn,
  PageHead,
  Panel,
  PanelKeys,
  PanelLink,
  ActionBar,
  Row,
  Rows,
  StatusWord,
  Table,
  TableMark,
  Pane,
  PaneRow,
  Stats,
  Workspace,
  useAppProduct,
  type QuickAction,
} from '@intafaced/ui/app';
import type { OwnAgent, OwnAgentRunRow } from '@intafaced/contracts/agents-own';
import {
  AGENTS_OWN_GET,
  AGENTS_OWN_IDENTITY_GET,
  AGENTS_OWN_IDENTITY_REVOKE,
  AGENTS_OWN_LIMITS_GET,
  AGENTS_OWN_PAUSE,
  AGENTS_OWN_POLICY_GET,
  AGENTS_OWN_RULES_LIST,
  AGENTS_OWN_RUNS,
  AGENTS_OWN_STATUS,
  AGENTS_OWN_USAGE_LIMITS_GET,
} from '@intafaced/contracts/agents-own-procedures';
import { allowancesSchema, ordersSchema, pnlSchema, type AgentPnl } from '@intafaced/contracts/customer-more-agentallowance';
import { OWN_AGENTS_RESULTS } from '@intafaced/contracts/trade-own-agents-procedures';
import type { z } from 'zod';
import { useApi } from '../../session';
import { navigate } from '../../../app/location';
import { num } from '../../../data/figures';
import { parseAmount } from '../../../shared/money';
import { chartValue } from '../../../shared/chart-value';
import { marketName } from '../../../data/market-name';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { clockTime, dayIn, stamp } from '../../../shared/time';
import { agentGuardrailsCopy } from '../agent-guardrails-copy';
import { ruleWords } from '../AgentGuardrails';
import { AppFailure, AppRead, AgentSheet } from '../agents-room/app-parts';
import { agentPageCopy } from './agent-page-copy';
import '@intafaced/ui/app/rooms/agents.css';

export type AgentSettingsPage = 'Build' | 'Limits' | 'Rules' | 'Test' | 'Runs' | 'Allowance' | 'Identity';

type Order = z.infer<typeof ordersSchema>['orders'][number];
type Allowance = z.infer<typeof allowancesSchema>['allowances'][number];
type T = ReturnType<typeof agentPageCopy.useCopy>['t'];

const AGENTS = '/venue/own-agents';
const deskOf = (orders: readonly Order[] | null) => {
  const symbol = orders?.at(-1)?.symbol;
  return symbol ? `/trade/spot/${symbol.replace('/', '-')}` : '/trade';
};
const baseOf = (symbol: string) => symbol.split(/[-/]/)[0] ?? symbol;
const shortAddress = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
const money = (amount: string, asset: string) => `${num.exactPrice(amount)} ${asset}`;
const signed = (amount: string) => {
  const v = parseAmount(amount);
  return v > 0n ? `+${num.exactPrice(amount)}` : num.exactPrice(amount);
};
const shareOf = (part: string, whole: string): number => {
  const w = parseAmount(whole);
  if (w <= 0n) return 0;
  const permille = (parseAmount(part) * 1000n) / w;
  return Number(permille) / 1000;
};
const trendOf = (amount: string) => (parseAmount(amount) > 0n ? 'gain' : parseAmount(amount) < 0n ? 'loss' : 'flat');

export function AgentPage({ id, title, onPage }: { id: string; title: string; onPage: (page: AgentSettingsPage) => void }) {
  const api = useApi();
  const { t } = agentPageCopy.useCopy();
  const { timeZone, hideBalances } = usePreferences();
  const desktop = useAppProduct() === 'desktop';
  const agent = useResource((signal) => api.call(AGENTS_OWN_GET, { id }, { signal }), `own-agent:${id}`);
  const status = useResource((signal) => api.call(AGENTS_OWN_STATUS, { id }, { signal }), `own-status:${id}`);
  const limits = useResource((signal) => api.call(AGENTS_OWN_LIMITS_GET, { id }, { signal }), `own-limits:${id}`);
  const usage = useResource((signal) => api.call(AGENTS_OWN_USAGE_LIMITS_GET, { id }, { signal }), `own-usage-limits:${id}`);
  const runs = useResource((signal) => api.call(AGENTS_OWN_RUNS, { id, limit: 50 }, { signal }), `own-runs:${id}`);
  const rules = useResource((signal) => api.call(AGENTS_OWN_RULES_LIST, { id }, { signal }), `own-rules:${id}`);
  const policy = useResource((signal) => api.call(AGENTS_OWN_POLICY_GET, { id }, { signal }), `own-policy:${id}`);
  const identity = useResource((signal) => api.call(AGENTS_OWN_IDENTITY_GET, { id }, { signal }), `own-identity:${id}`);
  const path = `${AGENTS}/${encodeURIComponent(id)}`;
  const allowances = useResource((signal) => api.rest(`${path}/allowances`, allowancesSchema, { signal }), `own-allowances:${id}`);
  const orders = useResource((signal) => api.rest(`${path}/orders`, ordersSchema, { signal }), `own-orders:${id}`);
  const results = useResource((signal) => api.call(OWN_AGENTS_RESULTS, { agentIds: [id] }, { signal }), `own-results:${id}`);
  const pnl = useResource((signal) => api.rest(`${path}/pnl`, pnlSchema, { signal }), `own-pnl:${id}`);
  const [sheet, setSheet] = useState<'stop' | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [readAt] = useState(() => Date.now());

  const named = agent.resource.status === 'ready' ? agent.resource.data : null;
  const name = named ? named.name || named.template : '';
  const state = status.resource.status === 'ready' ? status.resource.data.status : null;
  const orderRows = orders.resource.status === 'ready' ? orders.resource.data.orders : null;
  const runRows = runs.resource.status === 'ready' ? runs.resource.data : null;
  const active =
    allowances.resource.status === 'ready' ? (allowances.resource.data.allowances.find((a) => a.status === 'active') ?? null) : null;
  const ran = (runRows?.length ?? 0) > 0 || (orderRows?.length ?? 0) > 0;
  const today = dayIn(new Date(readAt).toISOString(), timeZone);
  const ordersToday = orderRows?.filter((o) => dayIn(o.placedAt, timeZone) === today) ?? null;
  const result = results.resource.status === 'ready' ? (results.resource.data.agents.find((row) => row.agentId === id) ?? null) : null;
  const made: Made | null = result
    ? {
        week: result.week.made,
        today: result.today.made,
        asset: result.asset,
        test: results.resource.status === 'ready' && results.resource.data.test,
      }
    : null;
  const refusedToday = result ? result.today.refused : null;
  const desk = deskOf(orderRows);

  async function switchTo(next: 'pause' | 'resume', words: string) {
    setBusy(true);
    const res = await api.call(AGENTS_OWN_PAUSE, { id, paused: next === 'pause' });
    setBusy(false);
    if (res.ok) {
      setSaid(words);
      status.reload();
    } else setSaid(null);
    return res;
  }

  if (agent.resource.status === 'failed')
    return desktop ? (
      <div className="ag-room">
        <Workspace
          label={title}
          sideLabel={t('limitsTitle')}
          side={(['limitsTitle', 'allowanceTitle', 'rulesTitle', 'identityTitle'] as const).map((key) => (
            <Pane key={key} title={t(key)}>
              <p className="ag-empty">{t('unread')}</p>
            </Pane>
          ))}
        >
          <Pane level={1} title={title} />
          <Pane flush label={title}>
            <AppFailure result={agent.resource.failure} retry={agent.reload} />
          </Pane>
        </Workspace>
      </div>
    ) : (
      <Grid>
        <Col span={12}>
          <AppFailure result={agent.resource.failure} retry={agent.reload} />
        </Col>
      </Grid>
    );

  const paused = state === 'paused';
  const off = state === 'quarantined' || state === 'disabled_by_kind';
  const stateWord = off ? t('off') : paused ? t('paused') : ran ? t('running') : t('notRun');
  const pauseKey: QuickAction<'pause' | 'run' | 'stop' | 'limits' | 'orders'> = paused
    ? { id: 'pause', label: t('resume'), icon: 'play', onPress: () => void switchTo('resume', t('resumedNote')) }
    : { id: 'pause', label: t('pause'), icon: 'pause', onPress: () => void switchTo('pause', t('pausedNote')) };
  const actions: QuickAction<'pause' | 'run' | 'stop' | 'limits' | 'orders'>[] = [
    ran || paused
      ? { ...pauseKey, disabled: busy || off }
      : { id: 'run', label: t('runOnce'), icon: 'play', onPress: () => onPage('Test') },
    { id: 'stop', tone: 'danger', label: t('stop'), icon: 'stop', onPress: () => setSheet('stop') },
    { id: 'limits', label: t('changeLimits'), icon: 'sliders', onPress: () => onPage('Limits') },
    { id: 'orders', label: t('itsOrders'), icon: 'desk', href: desk, onPress: () => navigate(desk) },
  ];
  const subLine = named
    ? [named.template, `v${named.version}`, active ? `${shortAddress(active.subAccount)}` : null].filter(Boolean).join(' · ')
    : undefined;

  const notice = off ? <Notice name={t('offNote')} /> : said ? <Notice icon={paused ? 'pause' : 'check'} name={said} /> : null;
  const figures = [
    {
      label: active ? t('allowanceLeft', { asset: active.asset }) : t('allowanceLeftNone'),
      value: active ? (
        hideBalances ? (
          '••••'
        ) : (
          <>
            {num.exactPrice(active.left)} <span className="app-t3">{t('ofAmount', { amount: num.exactPrice(active.amount) })}</span>
          </>
        )
      ) : allowances.resource.status === 'ready' ? (
        t('allowanceNone')
      ) : (
        t('unread')
      ),
    },
    {
      label: t('ordersToday'),
      value: result ? num.count(result.today.orders) : ordersToday ? num.count(ordersToday.length) : t('unread'),
    },
    { label: t('refusedToday'), value: refusedToday === null ? t('unread') : num.count(refusedToday) },
    {
      label: t('costMonth'),
      value:
        usage.resource.status === 'ready'
          ? hideBalances
            ? '••••'
            : money(usage.resource.data.spent, usage.resource.data.assetId)
          : t('unread'),
    },
  ];
  const meter =
    active && parseAmount(active.amount) > 0n ? (
      <Held left={1 - shareOf(active.left, active.amount)} label={t('allowanceLeft', { asset: active.asset })} />
    ) : null;
  const keys = <ActionBar actions={actions} label={t('actionsLabel')} />;
  const pnlKey = ran ? <Door href={desk}>{t('openDesk')}</Door> : undefined;
  const pnlBody = <PnlPanel resource={pnl} ran={ran} hide={hideBalances} t={t} />;
  const ordersCount = ordersToday && ordersToday.length > 0 ? t('ordersCount', { count: String(ordersToday.length) }) : undefined;
  const ordersKey = orderRows && orderRows.length > 0 ? <Door href={desk}>{t('ordersDesk')}</Door> : undefined;
  const ordersBody = (
    <AppRead resource={orders.resource} retry={orders.reload}>
      {(data) => <OrdersList orders={data.orders} t={t} />}
    </AppRead>
  );
  const runsCount = runRows && runRows.length > 0 ? num.count(runRows.length) : undefined;
  const runsKey = runRows && runRows.length > 0 ? <PanelLink onPress={() => onPage('Runs')}>{t('activity')}</PanelLink> : undefined;
  const runsBody = (
    <AppRead resource={runs.resource} retry={runs.reload}>
      {(rows) => <RunsList rows={rows} t={t} />}
    </AppRead>
  );
  const limitsKey = <PanelLink onPress={() => onPage('Limits')}>{t('change')}</PanelLink>;
  const limitsBody = (
    <AppRead resource={limits.resource} retry={limits.reload} rows={4}>
      {(view) => {
        const asset = view.assetId;
        const set = (v: string | null | undefined) => (v ? money(v, asset) : t('notSet'));
        const month = usage.resource.status === 'ready' ? usage.resource.data : null;
        const cap = view.limits?.perPeriod ?? null;
        return (
          <Rows>
            <li>
              <Row size="one" name={t('perCall')} value={set(view.limits?.perCall)} />
            </li>
            <li>
              <Row size="one" name={t('perSession')} value={set(view.limits?.perSession)} />
            </li>
            <li>
              <Row
                name={t('perMonth')}
                sub={month && cap && parseAmount(cap) > 0n ? <Held left={shareOf(month.spent, cap)} label={t('perMonth')} /> : undefined}
                value={
                  cap ? (
                    <>
                      {month ? num.exactPrice(month.spent) : t('unread')}{' '}
                      <span className="app-t3">{t('ofAmount', { amount: money(cap, asset) })}</span>
                    </>
                  ) : (
                    t('notSet')
                  )
                }
                masked={hideBalances}
              />
            </li>
            <li>
              <Row size="one" name={t('alertAt')} value={month?.alertAt ? money(month.alertAt, month.assetId) : t('notSet')} />
            </li>
          </Rows>
        );
      }}
    </AppRead>
  );
  const allowanceBody = (
    <AppRead resource={allowances.resource} retry={allowances.reload} rows={3}>
      {(data) => <AllowanceRows allowance={active ?? data.allowances[0] ?? null} onPage={onPage} t={t} />}
    </AppRead>
  );
  const rulesCount =
    rules.resource.status === 'ready' && policy.resource.status === 'ready'
      ? num.count(rules.resource.data.length + policy.resource.data.rules.length)
      : undefined;
  const rulesKey = <PanelLink onPress={() => onPage('Rules')}>{t('edit')}</PanelLink>;
  const rulesBody = (
    <AppRead resource={rules.resource} retry={rules.reload}>
      {(tools) => (
        <AppRead resource={policy.resource} retry={policy.reload}>
          {(view) => <RulesRows tools={tools} policy={view} t={t} />}
        </AppRead>
      )}
    </AppRead>
  );
  const identityBody = (
    <AppRead resource={identity.resource} retry={identity.reload} rows={4}>
      {(view) => <IdentityLines token={view.token} onPage={onPage} reload={identity.reload} t={t} />}
    </AppRead>
  );
  const stopSheet =
    sheet === 'stop' ? (
      <AgentSheet
        title={t('stopTitle', { name })}
        onClose={() => setSheet(null)}
        foot={
          <Key
            variant="grey"
            aria-disabled={busy || undefined}
            onClick={async () => {
              const res = await switchTo('pause', t('stopped'));
              if (res.ok) setSheet(null);
            }}
          >
            <Icon name="stop" small />
            {t('stopIt')}
          </Key>
        }
      >
        <p className="app-body">{t('stopBody')}</p>
        <Lines
          lines={[
            {
              label: t('restingOrders'),
              value: orderRows
                ? t('restingLeft', { count: String(orderRows.filter((o) => o.order?.status === 'open').length) })
                : t('unread'),
            },
            { label: t('completedActions'), value: t('notUndone') },
            { label: t('allowanceTitle'), value: t('allowanceStays') },
          ]}
        />
      </AgentSheet>
    ) : null;

  if (desktop)
    return (
      <>
        <div className="ag-room">
          <Workspace
            label={name}
            sideLabel={t('limitsTitle')}
            side={
              <>
                <Pane title={t('limitsTitle')} tools={limitsKey} flush>
                  {limitsBody}
                </Pane>
                <Pane title={t('allowanceTitle')} flush>
                  {allowanceBody}
                </Pane>
                <Pane title={t('rulesTitle')} count={rulesCount} tools={rulesKey} flush>
                  {rulesBody}
                </Pane>
                <Pane title={t('identityTitle')}>{identityBody}</Pane>
              </>
            }
          >
            <Pane
              level={1}
              title={name || '…'}
              sub={
                <>
                  <StatusWord tone={ran && !paused && !off ? 'live' : 'waiting'}>{stateWord}</StatusWord>
                  {subLine ? <span>{subLine}</span> : null}
                  <span>{t('readAt', { time: clockTime(readAt, timeZone) })}</span>
                </>
              }
              tools={<div className="ag-keys">{keys}</div>}
            />
            {notice ? <div className="ag-notice">{notice}</div> : null}
            <Pane label={t('heroLabel', { name })}>
              <div className="ag-figs">
                <div className="ag-made">
                  <MadeHero made={made} ran={ran} hide={hideBalances} t={t} />
                  {ran && results.resource.status === 'failed' ? (
                    <AppFailure result={results.resource.failure} retry={results.reload} />
                  ) : null}
                </div>
                <Stats items={figures} />
              </div>
              {meter ? <div className="ag-meter">{meter}</div> : null}
            </Pane>
            <PaneRow cols="var(--ag-pair)">
              <Pane title={t('pnlTitle')} count={t('pnlCount')} tools={pnlKey}>
                {pnlBody}
              </Pane>
              <Pane title={t('runsTitle')} count={runsCount} tools={runsKey} flush>
                {runsBody}
              </Pane>
            </PaneRow>
            <Pane title={t('ordersTitle')} count={ordersCount} tools={ordersKey} flush fill>
              {ordersBody}
            </Pane>
          </Workspace>
        </div>
        {stopSheet}
      </>
    );

  return (
    <>
      <Grid>
        <PageHead title={name || '…'} words={subLine} aside={t('readAt', { time: clockTime(readAt, timeZone) })} />
        {notice ? <Col span={12}>{notice}</Col> : null}
        <Col span={12}>
          <section className="app-panel app-agenthero app-agenthero--agent" aria-label={t('heroLabel', { name })}>
            <div className="app-balance">
              <OnlyOn on="phone">
                <div>
                  <Ident
                    icon="agent"
                    name={
                      <>
                        {name} <StatusWord tone={ran && !paused && !off ? 'live' : 'waiting'}>{stateWord}</StatusWord>
                      </>
                    }
                    sub={subLine}
                  />
                </div>
              </OnlyOn>
              <MadeHero made={made} ran={ran} hide={hideBalances} t={t} />
              {ran && results.resource.status === 'failed' ? <AppFailure result={results.resource.failure} retry={results.reload} /> : null}
            </div>
            <div className="app-agenthero__figs">
              <Figures items={figures} />
              {meter}
            </div>
            <div className="app-agenthero__keys">{keys}</div>
          </section>
        </Col>
        <Col span={8} stack="col">
          <Panel title={t('pnlTitle')} count={t('pnlCount')} action={pnlKey}>
            {pnlBody}
          </Panel>
          <Panel title={t('ordersTitle')} count={ordersCount} action={ordersKey}>
            {ordersBody}
          </Panel>
          <Panel title={t('runsTitle')} count={runsCount} action={runsKey}>
            {runsBody}
          </Panel>
        </Col>
        <Col span={4} stack="col">
          <Panel surface="ledger" title={t('limitsTitle')} action={limitsKey}>
            {limitsBody}
          </Panel>
          <Panel title={t('allowanceTitle')}>{allowanceBody}</Panel>
          <Panel title={t('rulesTitle')} count={rulesCount} action={rulesKey}>
            {rulesBody}
          </Panel>
          <Panel title={t('identityTitle')}>{identityBody}</Panel>
        </Col>
      </Grid>
      {stopSheet}
    </>
  );
}

type Made = { week: string | null; today: string | null; asset: string | null; test: boolean };
const toneOf = (amount: string | null) =>
  amount === null ? undefined : trendOf(amount) === 'loss' ? 'app-down' : trendOf(amount) === 'gain' ? 'app-gain' : undefined;
const shown = (amount: string | null, hide: boolean, t: T) => (amount === null ? t('unread') : hide ? '••••' : signed(amount));

function MadeHero({ made, ran, hide, t }: { made: Made | null; ran: boolean; hide: boolean; t: T }) {
  if (!ran)
    return (
      <>
        <div className="app-balance__label">{t('made')}</div>
        <p className="app-title">{t('notRunTitle')}</p>
        <p className="app-balance__when">{t('notRunBody')}</p>
      </>
    );
  return (
    <>
      <div className="app-balance__label">
        {t('made')}
        <IconKey icon="eye" label={hide ? t('show') : t('hide')} pressed={hide} onPress={() => savePreferences({ hideBalances: !hide })} />
      </div>
      <div className="app-hero">
        <span className={`app-hero__figure ${toneOf(made?.week ?? null) ?? ''}`.trim()}>{shown(made?.week ?? null, hide, t)}</span>
        {made?.asset ? <span className="app-hero__cur">{made.asset}</span> : null}
      </div>
      {made ? (
        <div className="app-balance__change">
          {made.asset === null ? (
            <span className="app-balance__when">{t('noAsset')}</span>
          ) : (
            <>
              <span className={toneOf(made.today)}>{t('today', { amount: shown(made.today, hide, t) })}</span>
            </>
          )}
        </div>
      ) : null}
    </>
  );
}

function PnlPanel({
  resource,
  ran,
  hide,
  t,
}: {
  resource: { resource: import('../../../shared/resource').Resource<AgentPnl>; reload: () => void };
  ran: boolean;
  hide: boolean;
  t: T;
}) {
  const { timeZone } = usePreferences();
  if (!ran) return <Note name={t('notRunTitle')} sub={t('pnlEmpty')} />;
  return (
    <AppRead resource={resource.resource} retry={resource.reload}>
      {(pnl) => {
        const fill = (f: NonNullable<AgentPnl['best']>) =>
          t('fillLine', {
            side: f.side === 'buy' ? t('bought') : t('sold'),
            amount: num.exactPrice(f.amount),
            base: baseOf(f.symbol),
            price: num.exactPrice(f.price),
            when: stamp(f.filledAt, timeZone),
          });
        return (
          <>
            <GainBars values={pnl.days.map((d) => chartValue(d.realised))} label={t('pnlBars')} />
            {pnl.best || pnl.worst ? (
              <Rows>
                {pnl.best ? (
                  <li>
                    <Row
                      size="one"
                      name={t('bestFill')}
                      sub={fill(pnl.best)}
                      value={signed(pnl.best.realised)}
                      trend="gain"
                      masked={hide}
                    />
                  </li>
                ) : null}
                {pnl.worst ? (
                  <li>
                    <Row
                      size="one"
                      name={t('hardestFill')}
                      sub={fill(pnl.worst)}
                      value={signed(pnl.worst.realised)}
                      trend="loss"
                      masked={hide}
                    />
                  </li>
                ) : null}
              </Rows>
            ) : null}
          </>
        );
      }}
    </AppRead>
  );
}

function OrdersList({ orders, t }: { orders: readonly Order[]; t: T }) {
  const { timeZone } = usePreferences();
  if (orders.length === 0) return <Note name={t('notRunTitle')} sub={t('ordersEmpty')} />;
  const newest = [...orders].sort((a, b) => Date.parse(b.placedAt) - Date.parse(a.placedAt));
  const statusOf = (o: Order) => o.order?.status ?? t(`state_${o.state}`);
  return (
    <>
      <OnlyOn on="phone">
        <div>
          <Rows>
            {newest.slice(0, 4).map((o) => (
              <li key={o.orderId}>
                <Row
                  lead={<Coin asset={baseOf(marketName(o.symbol))} />}
                  name={t('orderLine', {
                    side: o.side === 'buy' ? t('buy') : t('sell'),
                    size: num.exactPrice(o.size),
                    base: baseOf(o.symbol),
                  })}
                  sub={t('orderAt', { time: stamp(o.placedAt, timeZone), price: num.exactPrice(o.price) })}
                  value={<span className="app-firstcap">{statusOf(o)}</span>}
                />
              </li>
            ))}
          </Rows>
        </div>
      </OnlyOn>
      <OnlyOn on="desktop">
        <div>
          <Table
            label={t('ordersTitle')}
            columns={[
              { id: 'time', label: t('colTime'), start: true },
              { id: 'market', label: t('colMarket'), start: true },
              { id: 'side', label: t('colSide'), start: true },
              { id: 'size', label: t('colSize') },
              { id: 'price', label: t('colPrice') },
              { id: 'status', label: t('colStatus') },
            ]}
            rows={newest.slice(0, 6).map((o) => ({
              id: o.orderId,
              cells: {
                time: <span className="app-t2">{stamp(o.placedAt, timeZone)}</span>,
                market: <TableMark mark={<Coin asset={baseOf(marketName(o.symbol))} />}>{marketName(o.symbol)}</TableMark>,
                side: o.side === 'buy' ? t('buy') : t('sell'),
                size: num.exactPrice(o.size),
                price: num.exactPrice(o.price),
                status: <span className="app-t2 app-firstcap">{statusOf(o)}</span>,
              },
            }))}
          />
        </div>
      </OnlyOn>
    </>
  );
}

function RunsList({ rows, t }: { rows: readonly OwnAgentRunRow[]; t: T }) {
  const { timeZone } = usePreferences();
  if (rows.length === 0) return <Note name={t('runsEmptyTitle')} sub={t('runsEmpty')} />;
  const newest = [...rows].sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  const nameOf = (r: OwnAgentRunRow) => (r.sequence === null ? t('runWaiting') : t('runName', { n: String(r.sequence) }));
  const result = (r: OwnAgentRunRow) => t(`result_${r.status}`);
  const asset = newest[0]?.assetId ?? '';
  return (
    <>
      <OnlyOn on="phone">
        <div>
          <Rows>
            {newest.slice(0, 4).map((r, i) => (
              <li key={`${r.sessionId}:${r.sequence ?? r.requestId}:${i}`}>
                <Row
                  lead={
                    <Icon
                      name={r.status === 'refused' ? 'ban' : r.status === 'waiting' ? 'clock' : r.status === 'failed' ? 'alert' : 'check'}
                      small
                    />
                  }
                  name={[nameOf(r), r.task].filter(Boolean).join(' · ')}
                  sub={`${stamp(r.occurredAt, timeZone)} · ${result(r)}`}
                  value={num.exactPrice(r.cost)}
                  note={r.assetId}
                />
              </li>
            ))}
          </Rows>
        </div>
      </OnlyOn>
      <OnlyOn on="desktop">
        <div>
          <Table
            label={t('runsTitle')}
            columns={[
              { id: 'run', label: t('colRun'), start: true },
              { id: 'started', label: t('colStarted'), start: true },
              { id: 'result', label: t('colResult'), start: true },
              { id: 'task', label: t('colTask'), start: true },
              { id: 'cost', label: t('colCost', { asset }) },
            ]}
            rows={newest.slice(0, 5).map((r, i) => ({
              id: `${r.sessionId}:${r.sequence ?? r.requestId}:${i}`,
              cells: {
                run: nameOf(r),
                started: <span className="app-t2">{stamp(r.occurredAt, timeZone)}</span>,
                result: result(r),
                task: <span className="app-t2">{r.task ?? ''}</span>,
                cost: num.exactPrice(r.cost),
              },
            }))}
          />
        </div>
      </OnlyOn>
    </>
  );
}

function AllowanceRows({ allowance, onPage, t }: { allowance: Allowance | null; onPage: (p: AgentSettingsPage) => void; t: T }) {
  const { timeZone } = usePreferences();
  if (!allowance)
    return (
      <>
        <Rows>
          <li>
            <Row lead={<Lead icon="money" />} name={t('allowanceNone')} sub={t('allowanceNoneSub')} />
          </li>
        </Rows>
        <PanelKeys>
          <Key variant="grey" onClick={() => onPage('Allowance')}>
            {t('giveAllowance')}
          </Key>
        </PanelKeys>
      </>
    );
  const live = allowance.status === 'active';
  const sub =
    allowance.status === 'active'
      ? t('allowanceUntil', { when: stamp(allowance.endsAt, timeZone) })
      : allowance.status === 'ended'
        ? t('allowanceStatus_ended', { when: stamp(allowance.endsAt, timeZone) })
        : t(`allowanceStatus_${allowance.status}`);
  return (
    <>
      <Rows>
        <li>
          <Row
            lead={<Lead icon="money" />}
            name={t('allowanceAmount', {
              amount: num.exactPrice(allowance.amount),
              asset: allowance.asset,
              period: t(`period_${allowance.period}`),
            })}
            sub={sub}
            value={
              live ? (
                <span className="app-label app-t2">{t('allowanceLeftOf', { amount: num.exactPrice(allowance.left) })}</span>
              ) : undefined
            }
          />
        </li>
        <li>
          <Row lead={<Lead icon="layers" />} name={t('subOnly', { account: shortAddress(allowance.subAccount) })} sub={t('subOnlySub')} />
        </li>
        <li>
          <Row
            lead={<Lead icon="key" />}
            name={t('permission')}
            sub={allowance.permissionOnVenue ? t('permissionSigned') : t('permissionUnsigned')}
          />
        </li>
      </Rows>
      <PanelKeys>
        <Key variant="grey" onClick={() => onPage('Allowance')}>
          {live ? t('revokeAllowance') : t('giveAllowance')}
        </Key>
      </PanelKeys>
    </>
  );
}

function RulesRows({
  tools,
  policy,
  t,
}: {
  tools: readonly import('@intafaced/contracts/agents-own').OwnAgentRule[];
  policy: import('@intafaced/contracts/agents-own').OwnAgentPolicy;
  t: T;
}) {
  const { t: gt } = agentGuardrailsCopy.useCopy();
  if (tools.length === 0 && policy.rules.length === 0) return <Note name={t('rulesEmpty')} sub={t('rulesEmptySub')} />;
  return (
    <Rows>
      {policy.rules.map((r) => (
        <li key={r.id}>
          <Row
            lead={<Lead icon={r.effect === 'deny' ? 'ban' : 'check'} />}
            name={t(r.effect === 'deny' ? 'never' : 'allowed', { action: t(`policyAction_${r.action}`) })}
            sub={r.effect === 'deny' ? t('denyWins') : t(`scope_${r.scope}`)}
          />
        </li>
      ))}
      {tools.map((r) => (
        <li key={r.id}>
          <Row
            lead={<Lead icon={r.choice === 'hand_off' ? 'ban' : r.choice === 'ask_before' ? 'help' : 'check'} />}
            name={ruleWords(gt, r)}
          />
        </li>
      ))}
    </Rows>
  );
}

function IdentityLines({
  token,
  onPage,
  reload,
  t,
}: {
  token: import('@intafaced/contracts/agents-own').OwnAgentToken | null;
  onPage: (p: AgentSettingsPage) => void;
  reload: () => void;
  t: T;
}) {
  const api = useApi();
  const { timeZone } = usePreferences();
  const [failed, setFailed] = useState<ReactNode>(null);
  if (!token)
    return (
      <>
        <Rows>
          <li>
            <Row lead={<Lead icon="key" />} name={t('noToken')} sub={t('noTokenSub')} />
          </li>
        </Rows>
        <PanelKeys>
          <Key variant="grey" onClick={() => onPage('Identity')}>
            {t('issueToken')}
          </Key>
        </PanelKeys>
      </>
    );
  return (
    <>
      <Lines
        lines={[
          { label: t('owner'), value: t('you') },
          { label: t('scopes'), value: token.scopes.join(', ') },
          { label: t('tokenState'), value: t(`tokenState_${token.state}`) },
          { label: t('expires'), value: stamp(token.expiresAt, timeZone) },
        ]}
      />
      {failed}
      <PanelKeys>
        {token.state === 'active' ? (
          <Key
            variant="grey"
            onClick={async () => {
              const res = await api.call(AGENTS_OWN_IDENTITY_REVOKE, { id: token.agentId });
              if (res.ok) reload();
              else setFailed(<AppFailure result={res} />);
            }}
          >
            {t('revokeToken')}
          </Key>
        ) : (
          <Key variant="grey" onClick={() => onPage('Identity')}>
            {t('issueToken')}
          </Key>
        )}
      </PanelKeys>
    </>
  );
}

function Lead({ icon }: { icon: 'money' | 'layers' | 'key' | 'ban' | 'check' | 'help' }) {
  return <Icon name={icon} small />;
}

export type { OwnAgent };
