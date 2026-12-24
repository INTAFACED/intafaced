import { useRef, useState, type ReactNode } from 'react';
import {
  CanDo,
  Fail,
  Fields,
  Icon,
  Ident,
  Key,
  Lines,
  Row,
  Rows,
  Skel,
  StatusWord,
  Tag,
  TextField,
  UnitField,
  type IconName,
  type Line,
} from '@intafaced/ui/app';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { OwnAgentCatalogue } from '@intafaced/contracts/agents-own';
import { AGENTS_AGENT_GET } from '@intafaced/contracts/agents-agent-procedures';
import { AGENTS_OWN_CATALOGUE, AGENTS_OWN_CREATE } from '@intafaced/contracts/agents-own-procedures';
import { openOnBuilder } from '../agent-room/fresh-draft';
import { AGENTS_ROUTES_LIST } from '@intafaced/contracts/agents-routes-procedures';
import { useApi } from '../../session';
import { navigate } from '../../../app/location';
import { num } from '../../../data/figures';
import { useWhenSet } from '../../../shared/outside';
import { useResource, type Resource } from '../../../shared/resource';
import { uiCopy } from '../../../shared/ui-copy';
import { useVenueMode, VoltVenueFrame } from '../../trade';
import { isUnlinked, refusalText } from '../agent-connect-shared';
import { useOpeningRule } from '../agent-opening-rule';
import { Refusal, refusalCode } from '../agent-room/own-agent';
import { agentConnectCopy } from '../agent-connect-copy';
import { canonical, readAgentTerms, type AgentTerms } from '../agent-connect-api';
import { costRange, runCosts, type ActionRow, type CatalogueAgent, type Guardrail } from '../agents-catalogue';
import { agentsCatalogueCopy } from '../agents-catalogue-copy';
import { agentsHomeCopy } from './agents-home-copy';
import { carryAccount, carryWords } from './carried';
import { TRADING_TEMPLATES } from './fleet';
import { AgentSheet, AppFailure, AppRead, PressKey, WordTable, type Failed } from './app-parts';

type T = ReturnType<typeof agentsHomeCopy.useCopy>['t'];
export const isDrawn = ({ id }: Pick<OwnAgentCatalogue['templates'][number], 'id'>) => id === 'blank' || id in TRADING_TEMPLATES;

export function templateRow(t: T, template: OwnAgentCatalogue['templates'][number]) {
  const trading = TRADING_TEMPLATES[template.id];
  if (trading) return { lead: <Icon name={trading.icon} small />, name: t(`name_${trading.kind}`), sub: t(`about_${trading.kind}`) };
  return template.id === 'blank'
    ? { size: 'one' as const, lead: <Icon name="plus" small />, name: t('startBlank') }
    : {
        lead: <Icon name="help" small />,
        name: template.id === 'service-starter' ? t('templateStarter') : template.id,
        sub: t('templateStarterSub', { count: String(template.tools.length) }),
      };
}

export function NewAgentSheet({ first, onClose }: { first?: string; onClose: () => void }) {
  const api = useApi();
  const { t } = agentsHomeCopy.useCopy();
  const read = useResource((signal) => api.call(AGENTS_OWN_CATALOGUE, undefined, { signal }), 'own-catalogue');
  const visit = useRef(`picker:${crypto.randomUUID()}`);
  const [picked, setPicked] = useState(first);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const [described, setDescribed] = useState('');
  const templates = read.resource.status === 'ready' ? read.resource.data.templates.filter(isDrawn) : [];
  const chosen = templates.find((template) => template.id === picked) ?? templates[0];
  const code = refused ? refusalCode(refused) : null;
  async function make(template: string) {
    setBusy(true);
    setRefused(null);
    const res = await api.call(AGENTS_OWN_CREATE, { template, createKey: `${visit.current}:${template}` });
    setBusy(false);
    if (res.ok) {
      openOnBuilder(res.data.id);
      navigate(`/agents/${res.data.id}`, true);
    } else setRefused(res);
  }
  return (
    <AgentSheet
      title={t('newAgent')}
      onClose={onClose}
      foot={
        described.trim() ? (
          <PressKey
            lime
            onPress={() => {
              carryWords(described);
              navigate('/agents/new');
            }}
          >
            {t('draftThis')}
          </PressKey>
        ) : chosen ? (
          <PressKey lime off={busy} onPress={() => void make(chosen.id)}>
            {chosen.id === 'blank' ? t('makeBlank') : t('makeDraft', { name: templateRow(t, chosen).name })}
          </PressKey>
        ) : undefined
      }
    >
      <p className="app-label app-t2">{t('newIntro')}</p>
      <section className="app-box" aria-label={t('templates')}>
        <AppRead resource={read.resource} retry={read.reload}>
          {(data) => (
            <Rows label={t('templates')}>
              {data.templates.filter(isDrawn).map((template) => (
                <li key={template.id}>
                  <Row
                    {...templateRow(t, template)}
                    onPress={() => setPicked(template.id)}
                    trailing={template.id === chosen?.id ? <StatusWord tone="live">{t('chosen')}</StatusWord> : undefined}
                    chevron={template.id === 'blank' && template.id !== chosen?.id}
                  />
                </li>
              ))}
            </Rows>
          )}
        </AppRead>
      </section>
      <TextField
        label={t('draftWithAssistant')}
        hint={t('draftHint')}
        placeholder={t('draftPlaceholder')}
        value={described}
        maxLength={4000}
        onChange={(event) => setDescribed(event.target.value)}
      />
      {refused ? code ? <Fail name={<Refusal code={code} inline />} /> : <AppFailure result={refused} /> : null}
    </AgentSheet>
  );
}

export function ConnectSheet({ onClose }: { onClose: () => void }) {
  const api = useApi();
  const { t } = agentsHomeCopy.useCopy();
  const connect = agentConnectCopy.useCopy();
  const terms = useResource<AgentTerms | null>(async (signal) => {
    const read = await readAgentTerms(api, signal);
    return !read.ok && read.code === 'trade.user_venue_off' ? { ok: true, data: null } : read;
  }, 'agents-connect-terms');
  const [cap, setCap] = useState('');
  const [fund, setFund] = useState('');
  const [bad, setBad] = useState(false);
  const [short, setShort] = useState(false);
  const asset = terms.resource.status === 'ready' ? (terms.resource.data?.asset ?? null) : null;
  const moving = canonical(fund);
  function create() {
    const ask = { cap: canonical(cap), fund: moving };
    if (asset !== null && (cap.trim() || fund.trim())) {
      if (!ask.cap || !ask.fund) return setBad(true);
      carryAccount({ cap: ask.cap, fund: ask.fund });
    }
    navigate('/agents/connect');
  }
  return (
    <AgentSheet
      title={t('connectTitle')}
      onClose={onClose}
      wideFoot
      foot={
        <Key variant="lime" wide="money-last-step" onClick={create}>
          <Icon name="spark" small />
          {short
            ? t('connectTitle')
            : moving && asset
              ? t('createAccountWith', { amount: num.exactPrice(moving), asset })
              : t('createAccount')}
        </Key>
      }
    >
      <p className="app-label app-t2">{connect.t('description')}</p>
      <div className="app-box">
        <p className="app-agentsheet__group">{connect.t('canTitle')}</p>
        <CanDo label={connect.t('canTitle')} items={[t('ownAccount'), t('insideCap')]} />
        <p className="app-agentsheet__group">{connect.t('cannotTitle')}</p>
        <CanDo cannot label={connect.t('cannotTitle')} items={([1, 2, 3, 4, 5] as const).map((n) => connect.t(`cannot${n}`))} />
      </div>
      <AppRead resource={terms.resource} retry={terms.reload} rows={1}>
        {(data) =>
          data ? (
            <>
              {data.asset !== null ? (
                <section aria-label={t('createAccount')} className="app-fields">
                  <h3 className="app-agentsheet__sub">{t('createAccount')}</h3>
                  <WhenItOpens terms={data} onShort={setShort}>
                    <Fields two>
                      <UnitField label={t('cap')} hint={t('capHint')} unit={data.asset} value={cap} onChange={setCap} />
                      <UnitField label={t('firstMove')} hint={t('firstMoveHint')} unit={data.asset} value={fund} onChange={setFund} />
                    </Fields>
                    {bad ? (
                      <p className="app-label" role="alert">
                        {connect.t('amountBad')}
                      </p>
                    ) : null}
                  </WhenItOpens>
                </section>
              ) : null}
              <div className="app-box">
                <Lines
                  lines={[
                    {
                      label: t('mostItCanLose'),
                      value: moving && data.asset !== null ? `${num.exactPrice(moving)} ${data.asset}` : t('whatYouMoveIn'),
                    },
                    {
                      label: t('capAllowed'),
                      value:
                        data.ceiling !== null && data.asset !== null
                          ? t('capAllowedValue', { amount: num.exactPrice(data.ceiling), asset: data.asset })
                          : t('capAllowedUnset'),
                    },
                    ...(data.agentPermission?.reach === 'own_account_only' ? [{ label: t('reaches'), value: t('reachesValue') }] : []),
                    { label: t('holds'), value: t('holdsValue') },
                  ]}
                />
              </div>
            </>
          ) : (
            <p className="app-label app-t2">{connect.t('doorOff')}</p>
          )
        }
      </AppRead>
    </AgentSheet>
  );
}

type WhenItOpensProps = { terms: AgentTerms; onShort: (short: boolean) => void; children: ReactNode };

/** The fields for a new account, or, where the venue wants traded volume first, what it wants and counts instead of them. */
function WhenItOpens(props: WhenItOpensProps) {
  const asks = Boolean(props.terms.subAccountVolume);
  const mode = useVenueMode(!asks);
  if (props.terms.onlyOwnAccount) return <VenueRule {...props} />;
  if (!asks) return props.children;
  if (mode.mode === 'checking') return <Skel rows={1} label={uiCopy.t('loading')} />;
  if (mode.mode === 'off') return <VenueRule {...props} />;
  return (
    <VoltVenueFrame mode={mode}>
      <VenueRule {...props} />
    </VoltVenueFrame>
  );
}

function VenueRule({ terms, onShort, children }: WhenItOpensProps) {
  const rule = useOpeningRule(terms);
  const connect = agentConnectCopy.useCopy();
  useWhenSet(rule.state === 'short' || rule.state === 'never', onShort);
  if (rule.state === 'opens') return children;
  return (
    <>
      <p className="app-label app-t2" role="status" data-testid="agents-connect__volume" data-rule={rule.state}>
        {rule.words}
      </p>
      {rule.state !== 'unread' ? null : isUnlinked(rule.failure.code) ? (
        <p className="app-label" role="alert">
          {refusalText(connect.t, rule.failure)}
        </p>
      ) : (
        <AppFailure result={rule.failure} retry={rule.retry} />
      )}
    </>
  );
}

type Routes = readonly ProcedureOutput<typeof AGENTS_ROUTES_LIST>[number][];

export function rateLines(t: ReturnType<typeof agentsHomeCopy.useCopy>['t'], blank: string, g: Guardrail, routes: Routes): Line[] {
  const tasks = routes.filter((route) => route.capability === 'complete' && g.limits.allowedTasks.includes(route.task));
  return tasks.map((route) => ({
    label: tasks.length > 1 ? `${t('rate')}, ${route.task}` : t('rate'),
    value:
      route.inputPerMillion === null || route.outputPerMillion === null
        ? blank
        : t('rateValue', {
            input: num.asSent(route.inputPerMillion),
            output: num.asSent(route.outputPerMillion),
            asset: route.assetId,
          }),
  }));
}

export function DetailSheet({
  agent,
  name,
  about,
  icon,
  log,
  capWords,
  modeWords,
  refusalWords,
  onSession,
  onChain,
  onClose,
}: {
  agent: CatalogueAgent;
  name: string;
  about: string | null;
  icon: IconName;
  log: Resource<ActionRow[]>;
  capWords: (g: Guardrail, routes: Routes) => string;
  modeWords: (mode: string | null) => string;
  refusalWords: (code: string) => string;
  onSession: (agentId: string) => void;
  onChain: () => void;
  onClose: () => void;
}) {
  const api = useApi();
  const { t } = agentsHomeCopy.useCopy();
  const old = agentsCatalogueCopy.useCopy();
  const [more, setMore] = useState(false);
  const read = useResource(async (signal) => {
    if (agent.kind !== 'session') return { ok: true as const, data: null };
    const [guard, routes] = await Promise.all([
      api.call(AGENTS_AGENT_GET, { agentId: agent.id }, { signal }),
      api.call(AGENTS_ROUTES_LIST, undefined, { signal }),
    ]);
    if (!guard.ok) return guard;
    return { ok: true as const, data: { g: guard.data, routes: routes.ok ? routes.data : [] } };
  }, `agent-detail:${agent.id}`);
  const parked = agent.kind === 'unwired' || agent.kind === 'staff';
  const g = read.resource.status === 'ready' ? (read.resource.data?.g ?? null) : null;
  const cost = (task: string) => (log.status === 'ready' ? costRange(runCosts(log.data, agent.id, task)) : null);
  const range = g?.limits.allowedTasks.map(cost).find(Boolean) ?? null;
  let foot: ReactNode;
  if (agent.kind === 'session')
    foot = (
      <PressKey lime off={!g?.enabled} onPress={() => onSession(agent.id)}>
        {old.t('openSession')}
      </PressKey>
    );
  else if (parked)
    foot = (
      <PressKey off describedBy={`agent-blocker-${agent.id}`}>
        {old.t('openSession')}
      </PressKey>
    );
  return (
    <AgentSheet title={name} onClose={onClose} foot={foot}>
      <div className="app-agentsheet__ident">
        <Ident
          icon={icon}
          name={
            <>
              {name} <Tag>{old.t(`kind_${agent.kind}`)}</Tag>
            </>
          }
          sub={about ?? undefined}
        />
      </div>
      {parked ? (
        <p className="app-label app-t2" role="note" id={`agent-blocker-${agent.id}`}>
          {old.t(agent.kind === 'unwired' ? 'blocker_unwired' : 'blocker_staff')}
        </p>
      ) : null}
      {agent.kind === 'session' ? (
        <AppRead resource={read.resource} retry={read.reload}>
          {(data) =>
            !data?.g ? (
              <p className="app-label app-t2">{old.t('notRegistered')}</p>
            ) : (
              <>
                <div className="app-box">
                  <Rows label={old.t('tools')}>
                    {data.g.tools.map((tool) => (
                      <li key={tool.name}>
                        <Row
                          size="one"
                          lead={<Icon name="check" small />}
                          name={<span lang="zxx">{tool.name}</span>}
                          value={
                            <span className="app-label app-t2">
                              {t(tool.mode === 'read' ? 'readOnly' : tool.requiresApproval ? 'asksFirst' : 'canChange')}
                            </span>
                          }
                        />
                      </li>
                    ))}
                  </Rows>
                </div>
                <div className="app-box">
                  <Lines
                    lines={[
                      ...rateLines(t, old.t('rateBlank'), data.g, data.routes),
                      { label: t('worstCase'), value: capWords(data.g, data.routes) },
                      {
                        label: t('expected'),
                        value: range ? `${num.asSent(range.low)} – ${num.asSent(range.high)}` : t('expectedNone'),
                      },
                      { label: t('actsAs'), value: t('actsAsValue') },
                      { label: old.t('permissionMode'), value: modeWords(data.g.capacityMode) },
                    ]}
                  />
                </div>
                <div>
                  <PressKey expanded={more} onPress={() => setMore(!more)}>
                    {t('toolDetail')}
                  </PressKey>
                </div>
                {more ? (
                  <>
                    <div className="app-box">
                      <WordTable
                        fold
                        headers={[
                          old.t('toolName'),
                          old.t('toolAccess'),
                          old.t('toolApproval'),
                          old.t('toolInputs'),
                          old.t('toolOutputs'),
                          old.t('toolRefusals'),
                        ]}
                        label={old.t('tools')}
                      >
                        {data.g.tools.map((tool) => (
                          <tr key={tool.name}>
                            <td>{tool.name}</td>
                            <td>{tool.mode}</td>
                            <td>{tool.requiresApproval ? old.t('approvalRequired') : old.t('approvalNone')}</td>
                            <td>{tool.shape ? <ShapeFields fields={tool.shape.input} /> : old.t('shapeUnpublished')}</td>
                            <td>{tool.shape ? <ShapeFields fields={tool.shape.output} /> : old.t('shapeUnpublished')}</td>
                            <td>
                              <ul>
                                {tool.refusals.map((code) => (
                                  <li key={code}>{refusalWords(code)}</li>
                                ))}
                              </ul>
                            </td>
                          </tr>
                        ))}
                      </WordTable>
                    </div>
                    <div className="app-box">
                      <Lines
                        lines={[
                          { label: old.t('state'), value: data.g.enabled ? old.t('enabled') : old.t('disabled') },
                          { label: old.t('version'), value: data.g.version },
                          { label: old.t('actions'), value: data.g.limits.maxActionsPerSession },
                          { label: old.t('tokens'), value: data.g.limits.maxOutputTokensPerCall },
                          { label: old.t('tasks'), value: data.g.limits.allowedTasks.join(', ') || old.t('none') },
                          { label: old.t('modules'), value: data.g.limits.allowedModules.join(', ') || old.t('none') },
                        ]}
                      />
                    </div>
                  </>
                ) : null}
                <p className="app-label app-t3">
                  {old.t('actsAsYou')} {t('opensNothing')}
                </p>
              </>
            )
          }
        </AppRead>
      ) : null}
      {agent.id === 'navigator' ? (
        <div className="app-box">
          <Row size="one" lead={<Icon name="key" small />} name={old.t('onChain')} chevron onPress={onChain} />
        </div>
      ) : null}
    </AgentSheet>
  );
}

function ShapeFields({ fields }: { fields: Readonly<Record<string, string>> }) {
  return (
    <ul>
      {Object.entries(fields).map(([field, type]) => (
        <li key={field}>
          {field}: {type}
        </li>
      ))}
    </ul>
  );
}
