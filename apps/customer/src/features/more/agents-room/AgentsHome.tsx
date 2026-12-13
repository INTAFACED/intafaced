import { useState } from 'react';
import {
  Col,
  CanDo,
  Door,
  Figures,
  Grid,
  Icon,
  IconKey,
  Key,
  Note,
  OnlyOn,
  PageHead,
  Panel,
  PanelKeys,
  PanelLink,
  QuickActions,
  Row,
  Rows,
  StatusWord,
  Table,
  TableMark,
  Tag,
  type QuickAction,
} from '@intafaced/ui/app';
import type { OwnAgentCatalogue } from '@intafaced/contracts/agents-own';
import { AGENTS_OWN_CATALOGUE } from '@intafaced/contracts/agents-own-procedures';
import { useApi, useSession } from '../../session';
import { navigate } from '../../../app/location';
import { num, splitNumber } from '../../../data/figures';
import { formatAmount, parseAmount } from '../../../shared/money';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { useResource, type Resource } from '../../../shared/resource';
import { isTestBuild } from '../../../shared/test-build';
import { Stamp } from '../../../shared/Stamp';
import { clockTime, dayIn } from '../../../shared/time';
import { t as copyText } from '../copy';
import { agentConnectCopy } from '../agent-connect-copy';
import { readAgentAccounts, readAgentActivity, readAgentConnections, readKeys, venueTotal } from '../agent-connect-api';
import { agentsReviewCopy } from '../agents-review-copy';
import { agentsCatalogueCopy } from '../agents-catalogue-copy';
import { AGENT_CATALOGUE, type ActionRow } from '../agents-catalogue';
import { AgentsCatalogue } from '../AgentsCatalogue';
import type { AgentTab } from '../Agents';
import { isVerifyFirst } from '../../../shared/api';
import { marketName } from '../../../data/market-name';
import { agentsHomeCopy } from './agents-home-copy';
import { ConnectSheet, isDrawn, NewAgentSheet, templateRow } from './AgentSheets';
import { AppFailure, AppRead, type Failed } from './app-parts';
import { allowanceLeft, fleetFigures, pauseAgents, readFleet, stateOf, templateIcon, type Fleet, type FleetAgent } from './fleet';
import { changeTone, shortAddress, useAgentNames } from './agent-words';
import { activityItems } from './activity';

const NEW_AGENT = '/agents/new';
const CONNECT = '/agents/connect';

type HomeSheet = { kind: 'new'; template?: string } | { kind: 'connect' };

export function AgentsHome({
  log,
  reload,
  onSession,
  onTab,
}: {
  log: Resource<ActionRow[]>;
  reload: () => void;
  onSession: (agentId: string) => void;
  onTab: (tab: AgentTab) => void;
}) {
  const { api, userId } = useSession();
  const { t } = agentsHomeCopy.useCopy();
  const { timeZone } = usePreferences();
  const fleet = useResource((signal) => readFleet(api, signal), `agents-fleet:${userId}`);
  const [sheet, setSheet] = useState<HomeSheet | null>(null);
  const [comparing, setComparing] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [pauseFailed, setPauseFailed] = useState<Failed | null>(null);
  const agents = fleet.resource.status === 'ready' ? fleet.resource.data.agents : null;
  const title = copyText('moreroutes.agents');
  const going = agents?.filter((agent) => agent.status === 'active') ?? [];
  const held = agents?.filter((agent) => agent.status === 'paused') ?? [];
  const resuming = going.length === 0 && held.length > 0;
  async function pauseAll() {
    if (pausing) return;
    setPausing(true);
    setPauseFailed(null);
    const failed = await pauseAgents(api, resuming ? held : going, !resuming);
    setPausing(false);
    if (failed && !failed.ok) setPauseFailed(failed);
    fleet.reload();
  }
  return (
    <>
      <Grid>
        <PageHead
          title={title}
          words={t('lede')}
          aside={
            fleet.resource.status === 'ready'
              ? t('readAt', { time: clockTime(Date.parse(fleet.resource.data.readAt), timeZone) })
              : undefined
          }
        />
        <Col span={12}>
          <section className="app-panel app-agenthero" aria-label={t('heroLabel')}>
            {fleet.resource.status === 'ready' ? (
              <Hero fleet={fleet.resource.data} />
            ) : (
              <div className="app-agenthero__read">
                <AppRead resource={fleet.resource} retry={fleet.reload} rows={1}>
                  {() => null}
                </AppRead>
              </div>
            )}
            <HeroKeys
              empty={agents !== null && agents.length === 0}
              onNew={() => setSheet({ kind: 'new' })}
              onConnect={() => setSheet({ kind: 'connect' })}
              onCompare={() => setComparing(true)}
              onPause={() => void pauseAll()}
              resuming={resuming}
            />
            {pauseFailed ? <AppFailure result={pauseFailed} /> : null}
          </section>
        </Col>
        <Col span={8} stack="col">
          {agents && agents.length > 0 ? (
            <Panel
              title={t('heroLabel')}
              count={agents.length}
              action={<PanelLink onPress={() => onTab('Sessions')}>{t('sessionHistory')}</PanelLink>}
            >
              <YourAgents agents={agents} />
            </Panel>
          ) : null}
          <AgentsCatalogue
            log={log}
            compareAsked={comparing}
            onCompareClosed={() => setComparing(false)}
            onSession={onSession}
            onCoach={() => onTab('Coach')}
            onChain={() => onTab('On-chain access')}
          />
        </Col>
        <Col span={4} stack="col">
          <YourAssistant onConnect={() => setSheet({ kind: 'connect' })} />
          <Templates onPick={(template) => setSheet({ kind: 'new', template })} />
          <Panel title={t('feedTitle')} action={<PanelLink onPress={() => onTab('Activity')}>{t('allActivity')}</PanelLink>}>
            <Feed log={log} reload={reload} agents={agents ?? []} />
          </Panel>
        </Col>
      </Grid>
      {sheet?.kind === 'new' ? <NewAgentSheet first={sheet.template} onClose={() => setSheet(null)} /> : null}
      {sheet?.kind === 'connect' ? <ConnectSheet onClose={() => setSheet(null)} /> : null}
    </>
  );
}

function Hero({ fleet: { agents, refusedCalls, test } }: { fleet: Fleet }) {
  const { t } = agentsHomeCopy.useCopy();
  const { hideBalances } = usePreferences();
  const nameOf = useAgentNames();
  if (agents.length === 0)
    return (
      <>
        <div className="app-balance">
          <div className="app-balance__label">
            {t('emptyLabel')}
            {isTestBuild() ? <Tag test>TEST</Tag> : null}
          </div>
          <p className="app-title">{t('emptyTitle')}</p>
          <p className="app-balance__when">{t('emptyBody')}</p>
        </div>
        <OnlyOn on="laptop">
          <div className="app-agenthero__words">
            <Figures
              items={[
                { label: t('neverDo'), value: t('neverDoValue') },
                { label: t('whoSets'), value: t('whoSetsValue') },
                { label: t('howStop'), value: t('howStopValue') },
              ]}
            />
          </div>
        </OnlyOn>
      </>
    );
  const count = (state: ReturnType<typeof stateOf>) => agents.filter((agent) => stateOf(agent) === state).length;
  const [running, paused, disabled, ready] = [count('running'), count('paused'), count('disabled'), count('ready')];
  const left = allowanceLeft(agents);
  const made = fleetFigures(agents);
  const shown = splitNumber(num.moneyChange(made.week));
  const refused = made.refused === null || refusedCalls === null ? null : made.refused + refusedCalls;
  const when =
    ready === agents.length
      ? ready === 1
        ? t('heroReady', { name: nameOf(agents[0]!) })
        : t('heroReadyMany', { count: String(ready) })
      : [
          t('heroRunning', { count: String(running) }),
          paused > 0 ? t('heroPaused', { count: String(paused) }) : null,
          disabled > 0 ? t('heroDisabled', { count: String(disabled) }) : null,
        ]
          .filter(Boolean)
          .join(', ');
  return (
    <>
      <div className="app-balance">
        <div className="app-balance__label">
          {t('madeLabel')}
          {test ? <Tag test>TEST</Tag> : null}
          <IconKey
            icon="eye"
            label={hideBalances ? t('show') : t('hide')}
            pressed={hideBalances}
            onPress={() => savePreferences({ hideBalances: !hideBalances })}
          />
        </div>
        <div className="app-hero" data-testid="agents-made">
          <span className="app-hero__figure">
            {hideBalances ? '••••' : shown.whole}
            {!hideBalances && shown.cents ? <span className="app-hero__cents">{shown.cents}</span> : null}
          </span>
        </div>
        <div className="app-balance__change">
          {made.today !== null && !hideBalances && changeTone(made.today) ? (
            <span className={`app-num ${changeTone(made.today)}`}>
              {made.today.startsWith('-') ? '▼' : '▲'} {t('madeToday', { amount: num.money(made.today.replace('-', '')) })}
            </span>
          ) : null}
          <span className="app-balance__when">{when}</span>
        </div>
      </div>
      <Figures
        items={[
          { label: t('running'), value: num.count(running) },
          {
            label: t('allowanceLeft'),
            value:
              left === null
                ? '—'
                : hideBalances
                  ? '••••'
                  : left.length === 0
                    ? '0'
                    : left.map((total) => `${num.exactPrice(total.amount)} ${total.asset}`).join(' + '),
          },
          { label: t('ordersToday'), value: made.orders === null ? '—' : num.count(made.orders) },
          { label: t('refusedToday'), value: refused === null ? '—' : num.count(refused) },
        ]}
      />
    </>
  );
}

function HeroKeys({
  empty,
  onNew,
  onConnect,
  onCompare,
  onPause,
  resuming,
}: {
  empty: boolean;
  onNew: () => void;
  onConnect: () => void;
  onCompare: () => void;
  onPause: () => void;
  resuming: boolean;
}) {
  const { t } = agentsHomeCopy.useCopy();
  const actions: QuickAction<'new' | 'assistant' | 'compare' | 'pause'>[] = [
    { id: 'new', label: t('newAgent'), icon: 'plus', href: NEW_AGENT, onPress: onNew },
    { id: 'assistant', label: t('assistant'), icon: 'spark', href: CONNECT, onPress: onConnect },
    { id: 'compare', label: t('compare'), icon: 'layers', onPress: onCompare },
    { id: 'pause', label: resuming ? t('resumeAll') : t('pauseAll'), icon: resuming ? 'arrow' : 'pause', onPress: onPause },
  ];
  return (
    <div className="app-agenthero__keys">
      <div className="app-moneyhero__keys app-only-p">
        <Key variant="lime" href={NEW_AGENT} onPress={onNew}>
          <Icon name="plus" small />
          {t('newAgent')}
        </Key>
        {empty ? (
          <Door href={CONNECT} onPress={onConnect}>
            {t('connectTitle')}
          </Door>
        ) : (
          <Key variant="grey" href={CONNECT} onPress={onConnect}>
            <Icon name="spark" small />
            {t('connectTitle')}
          </Key>
        )}
      </div>
      <OnlyOn on="laptop">
        <QuickActions bare actions={actions} label={t('actionsLabel')} />
      </OnlyOn>
    </div>
  );
}

function YourAgents({ agents }: { agents: readonly FleetAgent[] }) {
  const { t } = agentsHomeCopy.useCopy();
  const { hideBalances } = usePreferences();
  const nameOf = useAgentNames();
  const without = (agent: FleetAgent, none: string) => (agent.allowance === 'unread' ? '—' : none);
  const markets = (agent: FleetAgent) => {
    if (typeof agent.result === 'string') return null;
    if (agent.result.plan?.rules.kind === 'stop') return t('everyPosition');
    return agent.result.markets.map(marketName).join(', ') || null;
  };
  const account = (agent: FleetAgent) =>
    typeof agent.result !== 'string' && agent.result.plan?.rules.kind === 'stop'
      ? t('mainAccount')
      : typeof agent.allowance === 'string'
        ? without(agent, t('noAccount'))
        : shortAddress(agent.allowance.subAccount);
  const status = (agent: FleetAgent) => {
    const state = stateOf(agent);
    return (
      <StatusWord tone={state === 'running' ? 'live' : 'plain'}>
        <span data-testid="agent-status">{t(`state_${state}`)}</span>
      </StatusWord>
    );
  };
  const made = (agent: FleetAgent, span: 'today' | 'week') => {
    const value = typeof agent.result === 'string' || stateOf(agent) === 'ready' ? null : agent.result[span].made;
    if (value === null) return { text: '—', tone: 'app-t3' };
    return { text: hideBalances ? '••••' : num.moneyChange(value), tone: hideBalances ? '' : changeTone(value) };
  };
  const asset = agents.map(({ allowance }) => (typeof allowance === 'string' ? null : allowance.asset)).find(Boolean) ?? null;
  return (
    <>
      <OnlyOn on="phone">
        <Rows label={t('heroLabel')}>
          {agents.map((agent) => (
            <li key={agent.id}>
              <Row
                href={`/agents/${agent.id}`}
                lead={<Icon name={templateIcon(agent.template)} small />}
                name={nameOf(agent)}
                sub={[nameOf({ ...agent, name: '' }), markets(agent)].filter(Boolean).join(' · ')}
                value={<span className={made(agent, 'today').tone}>{made(agent, 'today').text}</span>}
                note={status(agent)}
                chevron
              />
            </li>
          ))}
        </Rows>
      </OnlyOn>
      <OnlyOn on="laptop">
        <div className="app-agenttable">
          <Table
            label={t('heroLabel')}
            columns={[
              { id: 'agent', label: t('colAgent'), start: true },
              { id: 'status', label: t('colStatus'), start: true },
              { id: 'on', label: t('colTradesOn'), start: true },
              { id: 'allowance', label: asset ? t('allowanceLeftIn', { asset }) : t('allowanceLeft') },
              { id: 'orders', label: t('ordersToday') },
              { id: 'today', label: t('colToday') },
              { id: 'week', label: t('colWeek') },
              { id: 'go', label: '' },
            ]}
            rows={agents.map((agent) => ({
              id: agent.id,
              onPress: () => navigate(`/agents/${agent.id}`),
              cells: {
                agent: (
                  <TableMark
                    mark={
                      <span className="app-row__lead">
                        <Icon name={templateIcon(agent.template)} small />
                      </span>
                    }
                  >
                    <a href={`/agents/${agent.id}`} onClick={(event) => event.stopPropagation()}>
                      {nameOf(agent)}
                    </a>
                  </TableMark>
                ),
                status: status(agent),
                on: (
                  <span className="app-label app-t2" title={typeof agent.allowance === 'string' ? undefined : agent.allowance.subAccount}>
                    {[markets(agent), account(agent)].filter(Boolean).join(' · ')}
                  </span>
                ),
                allowance: <AllowanceCell agent={agent} shown={asset} />,
                orders: typeof agent.result === 'string' ? '—' : num.count(agent.result.today.orders),
                today: <span className={made(agent, 'today').tone}>{made(agent, 'today').text}</span>,
                week: <span className={made(agent, 'week').tone}>{made(agent, 'week').text}</span>,
                go: (
                  <span className="app-row__chev">
                    <Icon name="chev" small />
                  </span>
                ),
              },
            }))}
          />
        </div>
      </OnlyOn>
    </>
  );
}

function AllowanceCell({ agent: { allowance }, shown }: { agent: FleetAgent; shown: string | null }) {
  const { t } = agentsHomeCopy.useCopy();
  const { hideBalances } = usePreferences();
  const money = (value: string) => (hideBalances ? '••••' : num.exactPrice(value));
  if (allowance === 'unread' || allowance === 'none')
    return <span className="app-t3">{allowance === 'unread' ? '—' : t('noAllowance')}</span>;
  return (
    <>
      {money(allowance.left)}{' '}
      <span className="app-t3">
        {t('ofAmount', { amount: money(allowance.amount), asset: allowance.asset === shown ? '' : allowance.asset }).trim()}
      </span>
    </>
  );
}

function YourAssistant({ onConnect }: { onConnect: () => void }) {
  const { api, userId } = useSession();
  const { t } = agentsHomeCopy.useCopy();
  const connect = agentConnectCopy.useCopy();
  const { hideBalances } = usePreferences();
  const read = useResource(async (signal) => {
    const accounts = await readAgentAccounts(api, signal);
    if (!accounts.ok) return accounts.code === 'trade.user_venue_off' ? { ok: true as const, data: null } : accounts;
    const account = accounts.data.accounts.find((row) => row.status === 'open') ?? null;
    if (!account) return { ok: true as const, data: null };
    const [connections, keys] = await Promise.all([readAgentConnections(api, signal), readKeys(api, signal)]);
    if (!connections.ok) return connections;
    if (!keys.ok) return keys;
    const names = connections.data.connections
      .filter((row) => row.accountId === account.accountId)
      .map((row) => ({ id: row.keyId, name: keys.data.keys.find((key) => key.id === row.keyId)?.name ?? row.keyId }));
    const day = new Date().toISOString().slice(0, 10);
    const logs = await Promise.all(names.map((key) => readAgentActivity(api, key.id, signal)));
    const calls = logs.reduce<number | null>(
      (sum, log) => (sum === null || !log.ok ? null : sum + log.data.rows.filter((row) => row.at.startsWith(day)).length),
      0,
    );
    return { ok: true as const, data: { account, names, calls } };
  }, `agents-assistant:${userId}`);
  const data = read.resource.status === 'ready' ? read.resource.data : null;
  const failed = read.resource.status === 'failed' && !isVerifyFirst(read.resource.failure) ? read.resource.failure : null;
  const money = (value: string) => (hideBalances ? '••••' : num.exactPrice(value));
  if (!data)
    return (
      <Panel title={t('yourAssistant')}>
        {failed ? <AppFailure result={failed} retry={read.reload} /> : null}
        <CanDo label={connect.t('canTitle')} items={[t('ownAccount'), t('insideCap')]} />
        <CanDo cannot label={connect.t('cannotTitle')} items={[t('neverMoves')]} />
        <PanelKeys>
          <Key variant="grey" href={CONNECT} onPress={onConnect}>
            <Icon name="spark" small />
            {t('connectTitle')}
          </Key>
        </PanelKeys>
      </Panel>
    );
  const { account, names, calls } = data;
  const total = venueTotal(account);
  return (
    <Panel title={t('yourAssistant')} count={account.name} action={<StatusWord tone="live">{t('open')}</StatusWord>}>
      <Figures
        items={[
          { label: t('balance'), value: total === null ? t('notOpened') : hideBalances ? '••••' : num.money(total) },
          { label: `${t('cap')}, ${account.asset}`, value: num.exactPrice(account.cap) },
          { label: `${t('movedIn')}, ${account.asset}`, value: money(formatAmount(parseAmount(account.cap) - parseAmount(account.room))) },
        ]}
      />
      <Rows label={t('yourAssistant')}>
        {names.map((key) => (
          <li key={key.id}>
            <Row
              size="one"
              href={CONNECT}
              lead={<Icon name="key" small />}
              name={
                <>
                  <bdi lang="und">{key.name}</bdi> <Tag>{t('agentTag')}</Tag>
                </>
              }
              trailing={<StatusWord tone="live">{t('connected')}</StatusWord>}
              chevron
            />
          </li>
        ))}
        {account.subAccount ? (
          <li>
            <Row
              size="one"
              lead={<Icon name="globe" small />}
              name={t('subAccount')}
              value={
                <span className="app-t2" title={account.subAccount}>
                  {shortAddress(account.subAccount)}
                </span>
              }
            />
          </li>
        ) : null}
        <li>
          <Row
            size="one"
            href={CONNECT}
            lead={<Icon name="clock" small />}
            name={t('everyCall')}
            value={calls === null ? undefined : <span className="app-label app-t2">{t('callsToday', { count: num.count(calls) })}</span>}
            chevron
          />
        </li>
      </Rows>
      <PanelKeys>
        <Key variant="grey" href={CONNECT}>
          {t('moveIn')}
        </Key>
        <Key variant="grey" href={CONNECT}>
          {t('revoke')}
        </Key>
      </PanelKeys>
    </Panel>
  );
}

function Templates({ onPick }: { onPick: (template: string) => void }) {
  const api = useApi();
  const { t } = agentsHomeCopy.useCopy();
  const read = useResource((signal) => api.call(AGENTS_OWN_CATALOGUE, undefined, { signal }), 'own-catalogue');
  return (
    <Panel title={t('templates')} action={<span className="app-label app-t2">{t('templatesAside')}</span>}>
      <AppRead resource={read.resource} retry={read.reload}>
        {(data: OwnAgentCatalogue) => (
          <Rows label={t('templates')}>
            {data.templates.filter(isDrawn).map((template) => (
              <li key={template.id}>
                <Row {...templateRow(t, template)} chevron onPress={() => onPick(template.id)} />
              </li>
            ))}
          </Rows>
        )}
      </AppRead>
    </Panel>
  );
}

function When({ at }: { at: string }) {
  const { timeZone } = usePreferences();
  return dayIn(at, timeZone) === dayIn(new Date().toISOString(), timeZone) ? clockTime(Date.parse(at), timeZone) : <Stamp at={at} />;
}

function Feed({ log, reload, agents }: { log: Resource<ActionRow[]>; reload: () => void; agents: readonly FleetAgent[] }) {
  const { t } = agentsHomeCopy.useCopy();
  const review = agentsReviewCopy.useCopy();
  const catalogue = agentsCatalogueCopy.useCopy();
  const { hideBalances } = usePreferences();
  const nameOf = useAgentNames();
  const who = (id: string) => {
    const own = agents.find((agent) => agent.id === id);
    if (own) return nameOf(own);
    return AGENT_CATALOGUE.some((agent) => agent.id === id) ? catalogue.t(`name_${id}` as 'name_navigator') : id;
  };
  return (
    <AppRead resource={log} retry={reload}>
      {(rows) => {
        const traded = agents.flatMap((agent) => activityItems(t, agent, nameOf(agent), hideBalances));
        const called = () =>
          rows.map((row) => ({
            id: row.id,
            at: row.occurredAt,
            icon: row.status === 'executed' ? ('agent' as const) : ('ban' as const),
            name: `${who(row.agentId)}: ${review.t(`kind_${row.kind}` as 'kind_completion')}`,
            more: row.tool ?? row.task ?? null,
            value: review.t(`status_${row.status}`),
            tone: 'app-t2 app-firstcap',
          }));
        const items = (traded.length > 0 ? traded : called()).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
        const only = agents.length === 1 ? agents[0]! : null;
        return items.length === 0 ? (
          <Note name={only ? t('notRun', { name: nameOf(only) }) : t('feedEmpty')} sub={t('feedEmptySub')} />
        ) : (
          <Rows label={t('feedTitle')}>
            {items.slice(0, 6).map((item) => (
              <li key={item.id}>
                <Row
                  lead={<Icon name={item.icon} small />}
                  name={item.name}
                  sub={
                    <>
                      <When at={item.at} />
                      {item.more ? ` · ${item.more}` : null}
                    </>
                  }
                  value={<span className={item.tone}>{item.value}</span>}
                />
              </li>
            ))}
          </Rows>
        );
      }}
    </AppRead>
  );
}
