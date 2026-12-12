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
import { num } from '../../../data/figures';
import { formatAmount, parseAmount } from '../../../shared/money';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import { useResource, type Resource } from '../../../shared/resource';
import { Stamp } from '../../../shared/Stamp';
import { clockTime } from '../../../shared/time';
import { t as copyText } from '../copy';
import { agentBuilderCopy } from '../agent-builder-copy';
import { agentConnectCopy } from '../agent-connect-copy';
import { readAgentAccounts, readAgentConnections, readKeys, venueTotal } from '../agent-connect-api';
import { agentsReviewCopy } from '../agents-review-copy';
import { agentsCatalogueCopy } from '../agents-catalogue-copy';
import { AGENT_CATALOGUE, type ActionRow } from '../agents-catalogue';
import { AgentsCatalogue } from '../AgentsCatalogue';
import type { AgentTab } from '../Agents';
import { agentsHomeCopy } from './agents-home-copy';
import { ConnectSheet, NewAgentSheet, templateRow } from './AgentSheets';
import { AppFailure, AppRead } from './app-parts';
import { allowanceLeft, readFleet, type FleetAgent } from './fleet';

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
  const agents = fleet.resource.status === 'ready' ? fleet.resource.data.agents : null;
  const title = copyText('moreroutes.agents');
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
              <Hero agents={fleet.resource.data.agents} today={fleet.resource.data.today} />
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
            />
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

function Hero({ agents, today }: { agents: readonly FleetAgent[]; today: { actions: number; refused: number } | null }) {
  const { t } = agentsHomeCopy.useCopy();
  const { hideBalances } = usePreferences();
  if (agents.length === 0)
    return (
      <>
        <div className="app-balance">
          <div className="app-balance__label">{t('emptyLabel')}</div>
          <p className="app-title">{t('emptyTitle')}</p>
          <p className="app-balance__when">{t('emptyBody')}</p>
        </div>
        <OnlyOn on="laptop">
          <div className="app-agenthero__words">
            <Figures
              items={[
                { label: t('neverDo'), value: t('neverDoValue') },
                { label: t('whoSets'), value: t('whoSetsValue') },
              ]}
            />
          </div>
        </OnlyOn>
      </>
    );
  const active = agents.filter((agent) => agent.status === 'active').length;
  const unread = agents.filter((agent) => agent.status === null).length;
  const disabled = agents.length - active - unread;
  const left = allowanceLeft(agents);
  return (
    <>
      <div className="app-balance">
        <div className="app-balance__label">
          {t('heroLabel')}
          {left?.test ? <Tag test>TEST</Tag> : null}
          <IconKey
            icon="eye"
            label={hideBalances ? t('show') : t('hide')}
            pressed={hideBalances}
            onPress={() => savePreferences({ hideBalances: !hideBalances })}
          />
        </div>
        <div className="app-hero">
          <span className="app-hero__figure">{active}</span>
          <span className="app-hero__cur">{t('heroOf', { total: String(agents.length) })}</span>
        </div>
        {disabled > 0 || unread > 0 ? (
          <div className="app-balance__change">
            <span className="app-balance__when">
              {[
                disabled > 0 ? t('heroDisabled', { count: String(disabled) }) : null,
                unread > 0 ? t('heroUnread', { count: String(unread) }) : null,
              ]
                .filter(Boolean)
                .join(', ')}
            </span>
          </div>
        ) : null}
      </div>
      <Figures
        items={[
          {
            label: t('allowanceLeft'),
            value:
              left === null
                ? '—'
                : hideBalances
                  ? '••••'
                  : left.totals.length === 0
                    ? '0'
                    : left.totals.map((total) => `${num.exactPrice(total.amount)} ${total.asset}`).join(' + '),
          },
          { label: t('actionsToday'), value: today ? today.actions : '—' },
          { label: t('refusedToday'), value: today ? today.refused : '—' },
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
}: {
  empty: boolean;
  onNew: () => void;
  onConnect: () => void;
  onCompare: () => void;
}) {
  const { t } = agentsHomeCopy.useCopy();
  const actions: QuickAction<'new' | 'assistant' | 'compare'>[] = [
    { id: 'new', label: t('newAgent'), icon: 'plus', href: NEW_AGENT, onPress: onNew },
    { id: 'assistant', label: t('assistant'), icon: 'spark', href: CONNECT, onPress: onConnect },
    { id: 'compare', label: t('compare'), icon: 'layers', onPress: onCompare },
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

const shortAddress = (address: string) => (address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address);

function YourAgents({ agents }: { agents: readonly FleetAgent[] }) {
  const { t } = agentsHomeCopy.useCopy();
  const builder = agentBuilderCopy.useCopy();
  const { hideBalances } = usePreferences();
  const money = (value: string) => (hideBalances ? '••••' : num.exactPrice(value));
  const name = (agent: FleetAgent) => agent.name || builder.t('untitled');
  const trades = (agent: FleetAgent) => (typeof agent.allowance === 'string' ? null : agent.allowance);
  const without = (agent: FleetAgent, none: string) => (agent.allowance === 'unread' ? '—' : none);
  const status = (agent: FleetAgent) => (
    <StatusWord tone={agent.status === 'active' ? 'live' : 'plain'}>
      <span data-testid="agent-status">
        {agent.status === null ? t('statusUnread') : builder.t(agent.status === 'active' ? 'status_active' : 'status_disabled')}
      </span>
    </StatusWord>
  );
  return (
    <>
      <OnlyOn on="phone">
        <Rows label={t('heroLabel')}>
          {agents.map((agent) => (
            <li key={agent.id}>
              <Row
                href={`/agents/${agent.id}`}
                lead={<Icon name="agent" small />}
                name={name(agent)}
                sub={builder.t(agent.state === 'published' ? 'versionPublished' : 'versionDraft', { version: String(agent.version) })}
                value={trades(agent) ? money(trades(agent)!.left) : without(agent, t('noAllowance'))}
                note={status(agent)}
                chevron
              />
            </li>
          ))}
        </Rows>
      </OnlyOn>
      <OnlyOn on="laptop">
        <Table
          label={t('heroLabel')}
          columns={[
            { id: 'agent', label: t('colAgent'), start: true },
            { id: 'status', label: t('colStatus'), start: true },
            { id: 'on', label: t('colTradesOn'), start: true },
            { id: 'allowance', label: t('allowanceLeft') },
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
                      <Icon name="agent" small />
                    </span>
                  }
                >
                  <a href={`/agents/${agent.id}`} onClick={(event) => event.stopPropagation()}>
                    {name(agent)}
                  </a>
                </TableMark>
              ),
              status: status(agent),
              on: (
                <span className="app-t2" title={trades(agent)?.subAccount}>
                  {trades(agent) ? shortAddress(trades(agent)!.subAccount) : without(agent, t('noAccount'))}
                </span>
              ),
              allowance: <AllowanceCell agent={agent} />,
              go: (
                <span className="app-row__chev">
                  <Icon name="chev" small />
                </span>
              ),
            },
          }))}
        />
      </OnlyOn>
    </>
  );
}

function AllowanceCell({ agent: { allowance } }: { agent: FleetAgent }) {
  const { t } = agentsHomeCopy.useCopy();
  const { hideBalances } = usePreferences();
  const money = (value: string) => (hideBalances ? '••••' : num.exactPrice(value));
  if (allowance === 'unread' || allowance === 'none')
    return <span className="app-t3">{allowance === 'unread' ? '—' : t('noAllowance')}</span>;
  return (
    <>
      {money(allowance.left)}{' '}
      <span className="app-t3">
        {t('ofAmount', { amount: money(allowance.amount), asset: allowance.asset })} {t(`period_${allowance.period}`)}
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
    return { ok: true as const, data: { account, names } };
  }, `agents-assistant:${userId}`);
  const data = read.resource.status === 'ready' ? read.resource.data : null;
  const money = (value: string) => (hideBalances ? '••••' : num.exactPrice(value));
  if (!data)
    return (
      <Panel title={t('yourAssistant')}>
        {read.resource.status === 'failed' ? <AppFailure result={read.resource.failure} retry={read.reload} /> : null}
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
  const { account, names } = data;
  const total = venueTotal(account);
  return (
    <Panel title={t('yourAssistant')} count={account.name} action={<StatusWord tone="live">{t('open')}</StatusWord>}>
      <Figures
        items={[
          { label: t('balance'), value: total === null ? t('notOpened') : money(total) },
          { label: t('cap'), value: num.exactPrice(account.cap) },
          { label: t('movedIn'), value: money(formatAmount(parseAmount(account.cap) - parseAmount(account.room))) },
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
          <Row size="one" href={CONNECT} lead={<Icon name="clock" small />} name={t('everyCall')} chevron />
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
            {data.templates.map((template) => (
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

function Feed({ log, reload, agents }: { log: Resource<ActionRow[]>; reload: () => void; agents: readonly FleetAgent[] }) {
  const { t } = agentsHomeCopy.useCopy();
  const review = agentsReviewCopy.useCopy();
  const catalogue = agentsCatalogueCopy.useCopy();
  const who = (id: string) =>
    agents.find((agent) => agent.id === id)?.name ||
    (AGENT_CATALOGUE.some((agent) => agent.id === id) ? catalogue.t(`name_${id}` as 'name_navigator') : id);
  return (
    <AppRead resource={log} retry={reload}>
      {(rows) =>
        rows.length === 0 ? (
          <Note name={t('feedEmpty')} sub={t('feedEmptySub')} />
        ) : (
          <Rows label={t('feedTitle')}>
            {rows.slice(0, 4).map((row) => (
              <li key={row.id}>
                <Row
                  lead={<Icon name={row.status === 'executed' ? 'agent' : 'ban'} small />}
                  name={`${who(row.agentId)}: ${review.t(`kind_${row.kind}` as 'kind_completion')}`}
                  sub={
                    <>
                      <Stamp at={row.occurredAt} />
                      {(row.tool ?? row.task) ? ` · ${row.tool ?? row.task}` : null}
                    </>
                  }
                  value={<span className="app-t2 app-firstcap">{review.t(`status_${row.status}`)}</span>}
                />
              </li>
            ))}
          </Rows>
        )
      }
    </AppRead>
  );
}
