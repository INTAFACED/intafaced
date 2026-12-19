import { useState } from 'react';
import { useApi } from '../session';
import { useResource, type Resource } from '../../shared/resource';
import { num } from '../../data/figures';
import {
  ChipGroup,
  ChooseField,
  Icon,
  IconKey,
  Note,
  Panel,
  PFoot,
  PLine,
  Tag,
  TextField,
  Tick,
  type IconName,
  OnlyOn,
} from '@intafaced/ui/app';
import { AgentSheet, AppRead, PressKey, WordTable } from './agents-room/app-parts';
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
import { agentsHomeCopy } from './agents-room/agents-home-copy';
import { DetailSheet, rateLines } from './agents-room/AgentSheets';
import { downloadCsv, toCsv } from './depth-csv';
import { usePreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';
import { RAW_CODE } from '../../shared/failure-words';
import type { UiLocale } from '../../shared/i18n';
import { AGENTS_ROUTES_LIST } from '@intafaced/contracts/agents-routes-procedures';
import { AGENTS_AGENT_GET, AGENTS_AGENT_CATALOGUE } from '@intafaced/contracts/agents-agent-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

type CatalogueKind = Exclude<AgentKind, 'staff'> | 'all';
const BEHIND_SEARCH = new Set(['merchant', 'launch', 'growth', 'risk-compliance']);
const KINDS: readonly CatalogueKind[] = ['all', 'session', 'room', 'unwired'];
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
  compareAsked,
  onCompareClosed,
  onSession,
  onCoach,
  onChain,
}: {
  log: Resource<ActionRow[]>;
  compareAsked: boolean;
  onCompareClosed: () => void;
  onSession: (agentId: string) => void;
  onCoach: () => void;
  onChain: () => void;
}) {
  const { t } = agentsCatalogueCopy.useCopy();
  const home = agentsHomeCopy.useCopy();
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<CatalogueKind>('all');
  const [sort, setSort] = useState<CatalogueSort>('catalogue');
  const [selected, setSelected] = useState<string | null>(null);
  const [comparing, setComparing] = useState<string[]>([]);
  const [compared, setCompared] = useState<string[] | null>(null);
  const api = useApi();
  const stored = useResource((signal) => api.call(AGENTS_AGENT_CATALOGUE, undefined, { signal }), 'agent-catalogue');
  const rows = stored.resource.status === 'ready' ? stored.resource.data : [];
  const catalogue = catalogueFromStored(rows);
  const metered = catalogue.filter((agent) => agent.kind === 'session').map((agent) => agent.id);
  const caps = useResource(
    async (signal) => {
      if (metered.length === 0) return { ok: true as const, data: {} };
      const [routes, ...guards] = await Promise.all([
        api.call(AGENTS_ROUTES_LIST, undefined, { signal }),
        ...metered.map((agentId) => api.call(AGENTS_AGENT_GET, { agentId }, { signal })),
      ]);
      const words: Record<string, string> = {};
      for (const [index, guard] of guards.entries())
        if (routes!.ok && guard.ok && guard.data) words[metered[index]!] = capWords(guard.data, routes!.data);
      return { ok: true as const, data: words };
    },
    `agent-caps:${metered.join(',')}`,
  );
  const known = (id: string) => AGENT_CATALOGUE.some((agent) => agent.id === id);
  const row = (id: string) => rows.find((r) => r.agentId === id);
  const label = (id: string) => (known(id) ? t(`name_${id}` as 'name_navigator') : (row(id)?.name ?? id));
  const about = (id: string) => (known(id) ? t(`about_${id}` as 'about_navigator') : (row(id)?.purpose ?? null));
  const line = (id: string) => (known(id) ? t(`line_${id}` as 'line_navigator') : about(id));
  const listed = finding ? catalogue : catalogue.filter((agent) => !BEHIND_SEARCH.has(agent.id));
  const shown = sortCatalogue(filterCatalogue(listed, { query, kind }, label), sort, label);
  const chosen = catalogue.find((agent) => agent.id === selected) ?? null;
  const pair = [...comparing, ...metered.filter((id) => !comparing.includes(id))].slice(0, Math.max(2, comparing.length));
  const opened = compared ?? (compareAsked && pair.length > 1 ? pair : null);
  const terms = (agent: CatalogueAgent): string => {
    if (agent.kind === 'room') return home.t('insideRoom');
    if (agent.kind === 'staff') return home.t('staffOnly');
    if (agent.kind === 'unwired') return home.t('notConnected');
    if (caps.resource.status === 'loading') return home.t('reading');
    return (caps.resource.status === 'ready' && caps.resource.data[agent.id]) || '—';
  };
  return (
    <>
      <Panel
        title={t('catalogueTitle')}
        count={listed.length || undefined}
        action={
          <OnlyOn on="desktop">
            <span className="app-label app-t2">{home.t('catalogueAside')}</span>
          </OnlyOn>
        }
      >
        <div className="app-agentsort">
          <ChipGroup<CatalogueKind>
            scroll
            label={t('kindFilter')}
            options={KINDS.map((id) => ({ id, label: id === 'all' ? t('kindAll') : t(`kind_${id}`) }))}
            chosen={kind}
            onChoose={setKind}
          />
          <IconKey icon="search" label={home.t('find')} pressed={finding} onPress={() => setFinding(!finding)} />
        </div>
        {finding ? (
          <div className="app-agentfilters">
            <TextField label={t('search')} value={query} maxLength={64} onChange={(event) => setQuery(event.target.value)} />
            <ChooseField
              label={t('sort')}
              value={sort}
              onChange={(value) => setSort(value as CatalogueSort)}
              options={SORTS.map((value) => ({ value, label: t(`sort_${value}`) }))}
            />
          </div>
        ) : null}
        <AppRead resource={stored.resource} retry={stored.reload} rows={5}>
          {() => (catalogue.length === 0 ? <Note name={t('catalogueEmpty')} /> : null)}
        </AppRead>
        {shown.map((agent) => {
          const usable = agentEnabled(agent, rows);
          const words = line(agent.id);
          return (
            <article key={agent.id} className="app-agentrow">
              <span className="app-agentrow__tick">
                {agent.kind === 'session' ? (
                  <Tick
                    label={home.t('compareAgent', { name: label(agent.id) })}
                    checked={comparing.includes(agent.id)}
                    onChange={(checked) => setComparing((ids) => (checked ? [...ids, agent.id] : ids.filter((id) => id !== agent.id)))}
                  />
                ) : null}
              </span>
              <span className="app-row__lead">
                <Icon name={AGENT_ICON[agent.id] ?? 'agent'} small />
              </span>
              <div className="app-agentrow__main">
                <div className="app-agentrow__name">
                  <h3 className="app-row__name">{label(agent.id)}</h3>
                  <OnlyOn on="desktop">
                    <span>
                      <Tag>{t(`kind_${agent.kind}`)}</Tag>
                    </span>
                  </OnlyOn>
                </div>
                <p className="app-row__sub">
                  <OnlyOn on="phone">
                    <span>{t(`kind_${agent.kind}`)} · </span>
                  </OnlyOn>
                  {words}
                </p>
              </div>
              <span className="app-agentrow__end">
                <OnlyOn on="desktop">
                  <span className={usable ? 'app-row__value' : 'app-row__value app-t2'}>{terms(agent)}</span>
                </OnlyOn>
                <span className="app-row__note app-t2" data-testid="agent-status">
                  {usable ? t('enabled') : t('disabled')}
                </span>
              </span>
              <PressKey pressed={selected === agent.id} onPress={() => setSelected(agent.id)}>
                {t('open')}
              </PressKey>
            </article>
          );
        })}
        <div className="app-agentcompare">
          <span className="app-label app-t2">
            {comparing.length < 2 ? home.t('pickTwo') : home.t('picked', { count: String(comparing.length) })}
          </span>
          {comparing.length < 2 ? null : (
            <PressKey onPress={() => setCompared([...comparing])}>{t('compareCount', { count: String(comparing.length) })}</PressKey>
          )}
        </div>
      </Panel>
      {opened ? (
        <AgentSheet
          title={home.t('compareSheet', { count: String(opened.length) })}
          onClose={() => {
            setCompared(null);
            onCompareClosed();
          }}
        >
          <CompareAgents ids={opened} label={label} />
          <p className="app-label app-t3">{home.t('compareActs')}</p>
        </AgentSheet>
      ) : null}
      {chosen ? (
        <DetailSheet
          key={chosen.id}
          agent={chosen}
          name={label(chosen.id)}
          about={about(chosen.id)}
          icon={AGENT_ICON[chosen.id] ?? 'agent'}
          log={log}
          capWords={capWords}
          modeWords={modeWords}
          refusalWords={refusalWords}
          onSession={onSession}
          onCoach={onCoach}
          onChain={onChain}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

function capWords(g: Guardrail, routes: readonly ProcedureOutput<typeof AGENTS_ROUTES_LIST>[number][]): string {
  const cap = g.limits.maxSpendPerSession;
  if (!cap) return agentsHomeCopy.t('capUnset');
  const asset = capAsset(g, routes);
  return asset
    ? agentsHomeCopy.t('capLine', { amount: num.exactPrice(cap), asset })
    : agentsCatalogueCopy.t('capNoAsset', { amount: num.asSent(cap) });
}

const AGENT_ICON: Readonly<Record<string, IconName>> = {
  navigator: 'compass',
  support: 'help',
  scanner: 'pulse',
  merchant: 'pay',
  'copy-intel': 'people',
  coach: 'book',
  launch: 'lock',
  growth: 'mail',
  portfolio: 'scale',
  'risk-compliance': 'shield',
};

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
  const home = agentsHomeCopy.useCopy();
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
    <div className="app-box">
      <AppRead resource={both.resource} retry={both.reload}>
        {({ routes, rows }) => (
          <WordTable pair headers={['', ...rows.map((row) => label(row.id))]} label={t('compareTitle')}>
            {(
              [
                [home.t('howUsed'), () => t('kind_session')],
                [t('tools'), (g: Guardrail) => list(g.tools.map((tool) => tool.name))],
                [t('compareModes'), (g: Guardrail) => list([...new Set(g.tools.map((tool) => tool.mode))])],
                [
                  t('spendCap'),
                  (g: Guardrail) => {
                    const cap = g.limits.maxSpendPerSession;
                    if (!cap) return t('noCap');
                    const asset = capAsset(g, routes);
                    return asset ? t('capPerSession', { amount: num.asSent(cap), asset }) : t('capNoAsset', { amount: num.asSent(cap) });
                  },
                ],
                [home.t('rate'), (g: Guardrail) => list(rateLines(home.t, t('rateBlank'), g, routes).map((line) => String(line.value)))],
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
    </div>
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

export function MyAgents({ log, reload }: { log: Resource<ActionRow[]>; reload: () => void }) {
  const { Copy, t } = agentsCatalogueCopy.useCopy();
  const preferences = usePreferences();
  const [exported, setExported] = useState<'done' | 'fail' | 'none' | null>(null);
  const when = (at: string) => stamp(at, preferences.timeZone);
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
                    <td>{preferences.hideBalances ? '••••' : num.asSent(row.spend)}</td>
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
