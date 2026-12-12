import { useRef, useState, type Ref } from 'react';
import { useApi } from '../session';
import { useResource, type Resource } from '../../shared/resource';
import { displayAmount } from '../../shared/money';
import {
  CanDo,
  ChooseField,
  Column,
  Icon,
  Key,
  Lines,
  Note,
  Panel,
  PFoot,
  PLine,
  StatusWord,
  Tag,
  TextField,
  Tick,
  ToolsPage,
  type IconName,
} from '@intafaced/ui/app';
import { useFocusStep } from '../../shared/focus-step';
import { agentConnectCopy } from './agent-connect-copy';
import { AppRead, PressKey, WordTable } from './agents-room/app-parts';
import {
  actionLogRows,
  ACTION_LOG_HEADER,
  agentEnabled,
  agentUse,
  AGENT_CATALOGUE,
  catalogueFromStored,
  filterCatalogue,
  sortCatalogue,
  type ActionRow,
  type AgentKind,
  type CatalogueAgent,
  type CatalogueSort,
  type Eligibility,
  type Guardrail,
} from './agents-catalogue';
import { agentsCatalogueCopy } from './agents-catalogue-copy';
import { MadeAgents, SharedAgents } from './agents-room/MadeAgents';
import { NavigatorOnChain } from './NavigatorOnChain';
import { downloadCsv, toCsv } from './depth-csv';
import { usePreferences } from '../../shared/preferences';
import { RAW_CODE } from '../../shared/failure-words';
import type { UiLocale } from '../../shared/i18n';
import { AGENTS_ROUTES_LIST } from '@intafaced/contracts/agents-routes-procedures';
import { AGENTS_AGENT_GET, AGENTS_AGENT_CATALOGUE } from '@intafaced/contracts/agents-agent-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';
import { dateTimeFormatter } from '@intafaced/i18n/display';

const KINDS: readonly (AgentKind | 'all')[] = ['all', 'session', 'room', 'staff', 'unwired'];
const SORTS: readonly CatalogueSort[] = ['catalogue', 'name'];

function capAsset(guardrail: Guardrail, routes: readonly ProcedureOutput<typeof AGENTS_ROUTES_LIST>[number][]): string | null {
  const assets = new Set(
    routes
      .filter((route) => route.capability === 'complete' && guardrail.limits.allowedTasks.includes(route.task))
      .map((route) => route.assetId),
  );
  return assets.size === 1 ? [...assets][0]! : null;
}

export function AgentsCatalogue({
  log,
  reload,
  onSession,
  onCoach,
}: {
  log: Resource<ActionRow[]>;
  reload: () => void;
  onSession: (agentId: string) => void;
  onCoach: () => void;
}) {
  const { Copy, t } = agentsCatalogueCopy.useCopy();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<AgentKind | 'all'>('all');
  const [sort, setSort] = useState<CatalogueSort>('catalogue');
  const [selected, setSelected] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string[]>([]);
  const [compared, setCompared] = useState<string[] | null>(null);
  const api = useApi();
  const stored = useResource((signal) => api.call(AGENTS_AGENT_CATALOGUE, undefined, { signal }), 'agent-catalogue');
  const rows = stored.resource.status === 'ready' ? stored.resource.data : [];
  const catalogue = catalogueFromStored(rows);
  const known = (id: string) => AGENT_CATALOGUE.some((agent) => agent.id === id);
  const row = (id: string) => rows.find((r) => r.agentId === id);
  const label = (id: string) => (known(id) ? t(`name_${id}` as 'name_navigator') : (row(id)?.name ?? id));
  const about = (id: string) => (known(id) ? t(`about_${id}` as 'about_navigator') : (row(id)?.purpose ?? null));
  const shown = sortCatalogue(filterCatalogue(catalogue, { query, kind }, label), sort, label);
  const chosen = catalogue.find((agent) => agent.id === selected) ?? null;
  const detail = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([selected], () => detail.current);
  return (
    <ToolsPage>
      <Column span={8}>
        <MadeAgents />
        <Panel title={t('catalogueTitle')} count={catalogue.length || undefined}>
          <PLine>
            <Copy k="catalogueIntro" />
          </PLine>
          <div className="app-agentfilters">
            <TextField label={t('search')} value={query} maxLength={64} onChange={(event) => setQuery(event.target.value)} />
            <ChooseField
              label={t('kindFilter')}
              value={kind}
              onChange={(value) => setKind(value as AgentKind | 'all')}
              options={KINDS.map((value) => ({ value, label: value === 'all' ? t('kindAll') : t(`kind_${value}`) }))}
            />
            <ChooseField
              label={t('sort')}
              value={sort}
              onChange={(value) => setSort(value as CatalogueSort)}
              options={SORTS.map((value) => ({ value, label: t(`sort_${value}`) }))}
            />
          </div>
          <AppRead resource={stored.resource} retry={stored.reload} rows={5}>
            {() => (catalogue.length === 0 ? <Note name={t('catalogueEmpty')} /> : null)}
          </AppRead>
          {shown.map((agent) => {
            const usable = agentEnabled(agent, rows);
            const parked = agent.kind === 'unwired' || agent.kind === 'staff';
            const words = about(agent.id);
            return (
              <article key={agent.id} className="app-agentrow" aria-current={selected === agent.id}>
                <span className="app-agentrow__tick">
                  {agent.kind === 'session' ? (
                    <Tick
                      label={t('compare')}
                      checked={comparing.includes(agent.id)}
                      onChange={(checked) => {
                        setComparing((ids) => (checked ? [...ids, agent.id] : ids.filter((id) => id !== agent.id)));
                        if (!checked) setCompared((ids) => ids && ids.filter((id) => id !== agent.id));
                      }}
                    />
                  ) : null}
                </span>
                <span className="app-row__lead">
                  <Icon name={AGENT_ICON[agent.id] ?? 'agent'} small />
                </span>
                <div className="app-agentrow__main">
                  <div className="app-agentrow__name">
                    <h3 className="app-row__name">{label(agent.id)}</h3>
                    <Tag>{t(`kind_${agent.kind}`)}</Tag>
                    <StatusWord tone={usable ? 'done' : 'plain'}>
                      <span data-testid="agent-status">{usable ? t('enabled') : t('disabled')}</span>
                    </StatusWord>
                  </div>
                  {words ? <p className="app-row__sub">{words}</p> : null}
                  {parked ? (
                    <p className="app-row__sub" role="note" id={`agent-blocker-${agent.id}`}>
                      <Copy k={agent.kind === 'unwired' ? 'blocker_unwired' : 'blocker_staff'} />
                    </p>
                  ) : null}
                </div>
                <div className="app-agentkeys">
                  <PressKey pressed={selected === agent.id} onPress={() => setSelected(agent.id)}>
                    <Copy k="open" />
                  </PressKey>
                  {agent.kind === 'session' ? (
                    <PressKey off={!usable} onPress={() => onSession(agent.id)}>
                      <Copy k="openSession" />
                    </PressKey>
                  ) : agent.tab === 'Coach' ? (
                    <PressKey onPress={onCoach}>
                      <Copy k="openCoach" />
                    </PressKey>
                  ) : agent.href ? (
                    <Key variant="grey" href={agent.href}>
                      <Copy k="openRoom" />
                    </Key>
                  ) : parked ? (
                    <PressKey off describedBy={`agent-blocker-${agent.id}`}>
                      <Copy k="openSession" />
                    </PressKey>
                  ) : null}
                </div>
              </article>
            );
          })}
          <PFoot>
            <PressKey off={comparing.length < 2} onPress={() => setCompared([...comparing])}>
              {comparing.length < 2 ? t('compareNone') : t('compareCount', { count: String(comparing.length) })}
            </PressKey>
          </PFoot>
        </Panel>
        {compared ? <CompareAgents ids={compared} label={label} /> : null}
        {chosen ? (
          <AgentDetail
            key={chosen.id}
            headingRef={detail}
            agent={chosen}
            name={label(chosen.id)}
            about={about(chosen.id)}
            onSession={onSession}
          />
        ) : null}
        <MyAgents log={log} reload={reload} />
      </Column>
      <Column span={4}>
        <AssistantWords />
        <SharedAgents />
      </Column>
    </ToolsPage>
  );
}

const AGENT_ICON: Readonly<Record<string, IconName>> = {
  navigator: 'compass',
  support: 'help',
  scanner: 'pulse',
  merchant: 'pay',
  'copy-intel': 'copy',
  coach: 'book',
  launch: 'lock',
  growth: 'mail',
  portfolio: 'money',
  'risk-compliance': 'shield',
};

function AssistantWords() {
  const { t } = agentConnectCopy.useCopy();
  return (
    <>
      <Panel title={t('canTitle')}>
        <CanDo label={t('canTitle')} items={[t('can1'), t('can2')]} />
      </Panel>
      <Panel title={t('cannotTitle')}>
        <CanDo cannot label={t('cannotTitle')} items={[t('cannot1'), t('cannot2'), t('cannot3'), t('cannot4'), t('cannot5')]} />
      </Panel>
    </>
  );
}

function AgentDetail({
  agent,
  name,
  about,
  onSession,
  headingRef,
}: {
  agent: CatalogueAgent;
  name: string;
  about: string | null;
  onSession: (agentId: string) => void;
  headingRef: Ref<HTMLHeadingElement>;
}) {
  const api = useApi();
  const { Copy, t } = agentsCatalogueCopy.useCopy();
  const guardrail = useResource(
    (signal) =>
      agent.kind === 'session'
        ? api.call(AGENTS_AGENT_GET, { agentId: agent.id }, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `agent-detail:${agent.id}`,
  );
  return (
    <Panel title={t('detailTitle')} count={name} headingRef={headingRef}>
      {about ? <PLine>{about}</PLine> : null}
      {agent.kind === 'unwired' || agent.kind === 'staff' ? (
        <p className="app-pline" role="note">
          <Copy k={agent.kind === 'unwired' ? 'blocker_unwired' : 'blocker_staff'} />
        </p>
      ) : null}
      {agent.kind === 'session' ? (
        <AppRead resource={guardrail.resource} retry={guardrail.reload} empty={t('notRegistered')}>
          {(g) =>
            g ? (
              <>
                <Lines
                  lines={[
                    { label: t('state'), value: g.enabled ? t('enabled') : t('disabled') },
                    { label: t('version'), value: g.version },
                    { label: t('actions'), value: g.limits.maxActionsPerSession },
                    { label: t('tokens'), value: g.limits.maxOutputTokensPerCall },
                    { label: t('spendCap'), value: g.limits.maxSpendPerSession ? displayAmount(g.limits.maxSpendPerSession) : t('noCap') },
                    { label: t('tasks'), value: g.limits.allowedTasks.join(', ') || t('none') },
                    { label: t('modules'), value: g.limits.allowedModules.join(', ') || t('none') },
                    { label: t('permissionMode'), value: modeWords(g.capacityMode) },
                  ]}
                />
                <PLine>
                  <Copy k="actsAsYou" />
                </PLine>
                <WordTable
                  headers={[t('toolName'), t('toolAccess'), t('toolApproval'), t('toolInputs'), t('toolOutputs'), t('toolRefusals')]}
                  label={t('tools')}
                >
                  {g.tools.map((tool) => (
                    <tr key={tool.name}>
                      <td>{tool.name}</td>
                      <td>{tool.mode}</td>
                      <td>{tool.requiresApproval ? t('approvalRequired') : t('approvalNone')}</td>
                      <td>{tool.shape ? <ShapeFields fields={tool.shape.input} /> : t('shapeUnpublished')}</td>
                      <td>{tool.shape ? <ShapeFields fields={tool.shape.output} /> : t('shapeUnpublished')}</td>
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
                <PLine top ruled>
                  <Copy k="costOpenNotice" />
                </PLine>
                <PFoot bare>
                  <PressKey off={!g.enabled} onPress={() => onSession(agent.id)}>
                    <Copy k="openSession" />
                  </PressKey>
                </PFoot>
              </>
            ) : null
          }
        </AppRead>
      ) : null}
      {agent.id === 'navigator' ? (
        <div className="app-partbody">
          <NavigatorOnChain />
        </div>
      ) : null}
    </Panel>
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

const MODES = ['research_only', 'read_only', 'draft_preview', 'confirm_each', 'bounded_autonomous'] as const;
function modeWords(mode: string | null): string {
  const { t } = agentsCatalogueCopy;
  if (mode === null) return t('mode_none');
  return (MODES as readonly string[]).includes(mode) ? t(`mode_${mode as (typeof MODES)[number]}`) : t('mode_other');
}
const REFUSALS = [
  'session_closed',
  'action_limit',
  'tool_not_declared',
  'module_not_allowed',
  'mode_unknown',
  'mode_forbids_write',
  'withdraw_scope_required',
  'tool_call_limit',
  'approval_required',
  'place_idempotency_required',
  'place_key_conflict',
  'task_not_allowed',
  'output_limit',
  'spend_limit',
  'price_unset',
  'funds_insufficient',
  'funds_unread',
  'copy_intel.returns_board_refused',
] as const;
export function refusalKeyWords(message: string, locale: UiLocale): { message: string; language: UiLocale } | null {
  const name = message.startsWith('agents.refused.') ? message.slice('agents.refused.'.length) : null;
  if (name === null || !(REFUSALS as readonly string[]).includes(name)) return null;
  const copy = agentsCatalogueCopy.forLocale(locale);
  const key = `refusal_${name as (typeof REFUSALS)[number]}` as const;
  return { message: copy.t(key), language: copy.languageFor(key) };
}
const RUN_REFUSALS = [
  'session_run_unset',
  'session_run_steps_over',
  'run.ended',
  'run.paused',
  'run_not_found',
  'request_id_replay',
  'window_unpaid',
  'provider_failed',
] as const;
function knownRefusalWords(code: string): string | null {
  const name = code.replace(/^agents\.(refused\.)?/, '');
  if ((REFUSALS as readonly string[]).includes(name)) return agentsCatalogueCopy.t(`refusal_${name as (typeof REFUSALS)[number]}`);
  if ((RUN_REFUSALS as readonly string[]).includes(name)) return agentsCatalogueCopy.t(`refusal_${name as (typeof RUN_REFUSALS)[number]}`);
  return null;
}
export function refusalWords(code: string): string {
  return knownRefusalWords(code) ?? code;
}
export function agentRefusal(message: string): { words: string; code: string | null } {
  if (!RAW_CODE.test(message.trim())) return { words: message, code: null };
  const code = message.trim();
  return { words: knownRefusalWords(code) ?? agentsCatalogueCopy.t('refusal_other'), code };
}
export function coachReasonWords(
  reason: 'curriculum_empty' | 'library_import_pending' | 'invented_library' | 'positions_not_decided' | 'advice_forbidden',
): string {
  return agentsCatalogueCopy.t(`coach_${reason}`);
}

function CompareAgents({ ids, label }: { ids: readonly string[]; label: (id: string) => string }) {
  const api = useApi();
  const { t } = agentsCatalogueCopy.useCopy();
  const both = useResource(
    async (signal) => {
      const [routes, ...guards] = await Promise.all([
        api.call(AGENTS_ROUTES_LIST, undefined, { signal }),
        ...ids.map((agentId) => api.call(AGENTS_AGENT_GET, { agentId }, { signal })),
      ]);
      if (!routes!.ok) return routes!;
      const rows: { id: string; guardrail: Guardrail | null }[] = [];
      for (const [index, guard] of guards.entries()) {
        if (!guard.ok) return guard;
        rows.push({ id: ids[index]!, guardrail: guard.data });
      }
      return { ok: true as const, data: { routes: routes!.data, rows } };
    },
    `agent-compare:${ids.join(',')}`,
  );
  const list = (values: readonly string[]) => (values.length ? values.join(', ') : t('none'));
  return (
    <Panel title={t('compareTitle')}>
      <AppRead resource={both.resource} retry={both.reload}>
        {({ routes, rows }) => (
          <WordTable headers={['', ...rows.map((row) => label(row.id))]} label={t('compareTitle')}>
            {(
              [
                [t('tools'), (g: Guardrail) => list(g.tools.map((tool) => tool.name))],
                [t('compareModes'), (g: Guardrail) => list([...new Set(g.tools.map((tool) => tool.mode))])],
                [
                  t('spendCap'),
                  (g: Guardrail) => {
                    const cap = g.limits.maxSpendPerSession;
                    if (!cap) return t('noCap');
                    const asset = capAsset(g, routes);
                    return asset
                      ? t('capPerSession', { amount: displayAmount(cap), asset })
                      : t('capNoAsset', { amount: displayAmount(cap) });
                  },
                ],
                [t('tasks'), (g: Guardrail) => list(g.limits.allowedTasks)],
                [t('eligibility'), (g: Guardrail) => eligibilityWords(g.eligibility)],
              ] as const
            ).map(([name, cell]) => (
              <tr key={name}>
                <td>{name}</td>
                {rows.map((row) => (
                  <td key={row.id}>{row.guardrail ? cell(row.guardrail) : t('notRegistered')}</td>
                ))}
              </tr>
            ))}
          </WordTable>
        )}
      </AppRead>
    </Panel>
  );
}

function eligibilityWords(eligibility: Eligibility | undefined): string {
  const { t } = agentsCatalogueCopy;
  if (!eligibility) return t('eligibilityUnstated');
  const plan = (value: string) => (value === 'none' || value === '' ? t('planNone') : value);
  if (eligibility.rule === 'none') return t('eligibleNoRule');
  if (eligibility.eligible) return t('eligiblePlan', { plan: plan(eligibility.yourPlan) });
  if (!eligibility.published) return t('notEligibleUnpublished');
  if (eligibility.code === 'agents.depth_invalid') return t('notEligiblePlanLimits', { plan: plan(eligibility.yourPlan) });
  return t('notEligiblePlan', { plans: eligibility.plans.join(', '), plan: plan(eligibility.yourPlan) });
}

function MyAgents({ log, reload }: { log: Resource<ActionRow[]>; reload: () => void }) {
  const { Copy, t } = agentsCatalogueCopy.useCopy();
  const preferences = usePreferences();
  const [exported, setExported] = useState<'done' | 'fail' | 'none' | null>(null);
  const when = (at: string) => dateTimeFormatter({ dateStyle: 'medium', timeStyle: 'short' }, preferences.language).format(new Date(at));
  return (
    <Panel title={t('mineTitle')}>
      <PLine>
        <Copy k="mineIntro" />
      </PLine>
      <AppRead resource={log} retry={reload} empty={t('mineEmpty')}>
        {(rows) => {
          const use = agentUse(rows);
          return (
            <>
              <WordTable
                headers={[t('colAgent'), t('colSessions'), t('colActions'), t('colOutcomes'), t('colSpend'), t('colLast')]}
                label={t('mineTitle')}
              >
                {use.map((row) => (
                  <tr key={row.agentId}>
                    <td lang="zxx">{row.agentId}</td>
                    <td>{row.sessions}</td>
                    <td>{row.actions}</td>
                    <td>
                      {row.executed} / {row.refused} / {row.failed}
                    </td>
                    <td>{preferences.hideBalances ? '••••' : displayAmount(row.spend)}</td>
                    <td>{when(row.lastUsed)}</td>
                  </tr>
                ))}
              </WordTable>
              <PLine top ruled>
                <Copy k="spendNote" />
              </PLine>
              <PFoot bare>
                <PressKey
                  onPress={() => {
                    if (!rows.length) return setExported('none');
                    setExported(downloadCsv('agent-action-log.csv', toCsv(ACTION_LOG_HEADER, actionLogRows(rows))) ? 'done' : 'fail');
                  }}
                >
                  <Copy k="exportLog" />
                </PressKey>
              </PFoot>
              {exported ? (
                <p className="app-pline" role="status">
                  <Copy k={exported === 'done' ? 'exportDone' : exported === 'fail' ? 'exportFail' : 'exportNone'} />
                </p>
              ) : null}
            </>
          );
        }}
      </AppRead>
    </Panel>
  );
}
