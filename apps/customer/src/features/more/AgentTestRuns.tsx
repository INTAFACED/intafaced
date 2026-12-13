import { useRef, useState, type ReactNode } from 'react';
import { useApi } from '../session';
import { useResource } from '../../shared/resource';
import type { ApiResult } from '../../shared/api';
import { Button, Select, Text, Checkbox } from '@intafaced/ui/lit';
import { KeyValue } from '@intafaced/ui/lit/templates';
import { DataTable, Failure, Field, Panel, Read, TextArea } from './agent-room/parts';
import { TabList } from '../protocol';
import { GuardOutcome, replyShown } from './AgentTestGuards';
import { toolWords } from './AgentGuardrails';
import { agentGuardrailsCopy } from './agent-guardrails-copy';
import { agentTestRunsCopy, hasTestRunsWords } from './agent-test-runs-copy';
import { type OwnAgent, type OwnAgentDryRunCheck, type OwnAgentDryRunEffect, type OwnAgentTestRun } from '@intafaced/contracts/agents-own';
import {
  AGENTS_OWN_CATALOGUE,
  AGENTS_OWN_BACKGROUND_RUN,
  AGENTS_OWN_TEST_RUN,
  AGENTS_OWN_TOOL_TEST,
  AGENTS_OWN_TEST_RUNS,
  AGENTS_OWN_ANALYTICS,
  AGENTS_OWN_DRY_RUN,
} from '@intafaced/contracts/agents-own-procedures';
import { Stamp } from '../../shared/Stamp';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Words = ReturnType<typeof agentTestRunsCopy.useCopy>['t'];
const REFUSAL_REASONS: ReadonlySet<Failed['reason']> = new Set(['error', 'forbidden', 'not_mounted']);
const refusalCode = (failed: Failed): string | null =>
  REFUSAL_REASONS.has(failed.reason) && /^agents\.[a-z_.]+$/.test(failed.message) ? failed.message : null;

function Answer({ failed }: { failed: Failed }) {
  const { t } = agentTestRunsCopy.useCopy();
  const code = refusalCode(failed);
  if (!code) return <Failure result={failed} />;
  const key = `code_${code.replaceAll('.', '_')}`;
  const words = hasTestRunsWords(key) ? t(key) : t('code_other');
  return (
    <p role="alert">
      {words} <code lang="zxx">{code}</code>
    </p>
  );
}

const inputWords = (t: Words, input: Readonly<Record<string, string>>) => {
  const entries = Object.entries(input).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return entries.length ? entries.map(([field, value]) => `${field}: ${value}`).join('; ') : t('noInput');
};

const slug = (tool: string) => tool.replaceAll('.', '_');
const moneyToolWords = (t: Words, kind: 'money' | 'would', tool: string) => {
  const key = `${kind}_${slug(tool)}`;
  return hasTestRunsWords(key) ? t(key) : tool;
};
const ASK_SHOWN = 80;
const shortAsk = (ask: string) => (ask.length > ASK_SHOWN ? `${ask.slice(0, ASK_SHOWN - 1)}…` : ask);

function Effect({ effect, checks }: { effect: OwnAgentDryRunEffect; checks: readonly OwnAgentDryRunCheck[] }) {
  const { t } = agentTestRunsCopy.useCopy();
  const tools = agentGuardrailsCopy.useCopy().t;
  if (effect.kind === 'refused') {
    const failed = checks.find((check) => !check.passed);
    return (
      <>
        {t('effect_refused', { check: failed ? t(`check_${failed.check}`) : effect.tool })} <code lang="zxx">{effect.code}</code>
      </>
    );
  }
  if (effect.kind === 'would_move')
    return <>{t('effect_would_move', { would: moneyToolWords(t, 'would', effect.tool), module: effect.module })}</>;
  const params = { tool: toolWords(tools, effect.tool), input: inputWords(t, effect.input), module: effect.module };
  if (effect.kind === 'ask') return <>{t('effect_ask', params)}</>;
  const reads = effect.dataClass === 'own_data' || effect.dataClass === 'market_data';
  return <>{t(reads ? 'effect_run_read' : 'effect_run_write', params)}</>;
}

function usePressKeys(prefix: string, agentId: string) {
  const keys = useRef({ visit: Date.now().toString(36), presses: 0, pending: null as { key: string; what: string } | null });
  return {
    next: (what: string) => {
      if (keys.current.pending?.what !== what) {
        keys.current.presses += 1;
        keys.current.pending = { key: `${prefix}:${agentId}:${keys.current.visit}:${keys.current.presses}`, what };
      }
      return keys.current.pending.key;
    },
    settled: () => {
      keys.current.pending = null;
    },
  };
}
type Catalogue = ReturnType<typeof useCatalogue>;
function useCatalogue() {
  const api = useApi();
  return useResource((signal) => api.call(AGENTS_OWN_CATALOGUE, undefined, { signal }), 'own-catalogue');
}

export function TestPanel({ agent }: { agent: OwnAgent }) {
  const { t } = agentTestRunsCopy.useCopy();
  const catalogue = useCatalogue();
  return (
    <Panel title={t('testTitle')} role="region" aria-label={t('testTitle')}>
      <p className="lt-muted">{t('testIntro')}</p>
      <EngineRun agent={agent} />
      <MoveTest agent={agent} catalogue={catalogue} />
      <DryRun agent={agent} catalogue={catalogue} />
    </Panel>
  );
}

function EngineRun({ agent }: { agent: OwnAgent }) {
  const api = useApi();
  const { t } = agentTestRunsCopy.useCopy();
  const [ask, setAsk] = useState('');
  const [content, setContent] = useState('');
  const [outputSchema, setOutputSchema] = useState('');
  const [ran, setRan] = useState<Extract<OwnAgentTestRun, { kind: 'engine_run' }> | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const keys = usePressKeys('own-test', agent.id);
  const [background, setBackground] = useState(false);
  const [started, setStarted] = useState(false);

  async function runTest() {
    setBusy(true);
    setRan(null);
    setRefused(null);
    setStarted(false);
    if (background) {
      const res = await api.call(AGENTS_OWN_BACKGROUND_RUN, { id: agent.id, requestId: keys.next(`background:${ask}`), ask });
      setBusy(false);
      if (res.ok || refusalCode(res)) keys.settled();
      if (!res.ok) return setRefused(res);
      setStarted(true);
      return;
    }
    const requestId = keys.next(JSON.stringify([ask, content, outputSchema]));
    const extras = { ...(content.trim() ? { content } : {}), ...(outputSchema.trim() ? { outputSchema } : {}) };
    const res = await api.call(AGENTS_OWN_TEST_RUN, { id: agent.id, requestId, ask, ...extras });
    setBusy(false);
    if (res.ok || refusalCode(res)) keys.settled();
    if (!res.ok) return setRefused(res);
    if (res.data.kind === 'engine_run') setRan(res.data);
  }

  return (
    <>
      <Text as="h3" variant="label">
        {t('runTitle')}
      </Text>
      <p className="lt-muted">{t('runIntro')}</p>
      <Field label={t('ask')} value={ask} maxLength={4000} onChange={(event) => setAsk(event.target.value)} />
      <TextArea label={t('contentField')} value={content} maxLength={8000} onChange={setContent} />
      <TextArea label={t('schemaField')} value={outputSchema} maxLength={4000} onChange={setOutputSchema} />
      <Checkbox checked={background} onCheckedChange={setBackground}>
        {t('runInBackground')}
      </Checkbox>
      <Button tone="primary" disabled={busy} onClick={() => void runTest()}>
        {t('runTest')}
      </Button>
      {started ? <p className="lt-muted">{t('backgroundStarted')}</p> : null}
      {refused ? <Answer failed={refused} /> : null}
      {ran ? (
        <section role="region" aria-label={t('engineRun')}>
          <Text as="h4" variant="label">
            {t('engineRun')} · {ran.label}
          </Text>
          <dl>
            <dt>{t('modeTerm')}</dt>
            <dd data-testid="run-mode">{t(`mode_${ran.mode}`)}</dd>
            <dt>{t('engineTerm')}</dt>
            <dd data-testid="run-engine">{t(`engine_${ran.engine}`)}</dd>
            <dt>{t('liveEngineTerm')}</dt>
            <dd data-testid="live-engine">{t(`liveEngine_${ran.liveEngine}`)}</dd>
            <dt>{t('billingTerm')}</dt>
            <dd data-testid="run-cost">
              {ran.cost} {ran.assetId}
            </dd>
          </dl>
          <GuardOutcome agentId={agent.id} run={ran} onDecided={setRan} />
          {ran.memory ? <MemoryOutcome memory={ran.memory} /> : null}
          {replyShown(ran) ? (
            <section role="region" aria-label={t('replyTitle')}>
              <Text as="h4" variant="label">
                {t('replyTitle')}
              </Text>
              <p>
                <span data-testid="reply-label">{ran.label}</span> <span data-testid="reply-text">{ran.reply}</span>
              </p>
            </section>
          ) : null}
          <DataTable label={t('logTitle')} headers={[t('colStep'), t('colWhat'), t('colLabel')]}>
            {ran.log.map((row) => (
              <tr key={row.step} data-step={row.step}>
                <td>{t(`step_${row.step}`)}</td>
                <td data-testid="log-text">{row.text}</td>
                <td data-testid="log-label">{row.label}</td>
              </tr>
            ))}
          </DataTable>
        </section>
      ) : null}
    </>
  );
}

function MoveTest({ agent, catalogue }: { agent: OwnAgent; catalogue: Catalogue }) {
  const api = useApi();
  const { t } = agentTestRunsCopy.useCopy();
  const [picked, setPicked] = useState('');
  const [tested, setTested] = useState<Extract<OwnAgentTestRun, { kind: 'tool_test' }> | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const keys = usePressKeys('own-tool-test', agent.id);

  async function testTool(tool: string) {
    setBusy(true);
    setTested(null);
    setRefused(null);
    const res = await api.call(AGENTS_OWN_TOOL_TEST, { id: agent.id, requestId: keys.next(tool), tool });
    setBusy(false);
    if (res.ok || refusalCode(res)) keys.settled();
    if (!res.ok) return setRefused(res);
    if (res.data.kind === 'tool_test') setTested(res.data);
  }

  return (
    <>
      <Text as="h3" variant="label">
        {t('moveTitle')}
      </Text>
      <p className="lt-muted">{t('moveIntro')}</p>
      <Read resource={catalogue.resource} retry={catalogue.reload}>
        {(offered) => {
          const money = offered.tools.filter((entry) => entry.movesMoney).map((entry) => entry.name);
          const tool = money.includes(picked) ? picked : (money[0] ?? '');
          return (
            <>
              <Select
                label={t('moveTool')}
                value={tool}
                onChange={setPicked}
                options={money.map((name) => ({ value: name, label: moneyToolWords(t, 'money', name) }))}
              />
              <Button tone="primary" disabled={busy || !tool} onClick={() => void testTool(tool)}>
                {t('moveTest')}
              </Button>
            </>
          );
        }}
      </Read>
      {refused ? <Answer failed={refused} /> : null}
      {tested ? (
        <section role="region" aria-label={t('wouldDo')}>
          <Text as="h4" variant="label">
            {t('wouldDo')} · {tested.label}
          </Text>
          <p data-testid="would-effect">
            <Effect effect={tested.effect} checks={tested.checks} />
          </p>
          <p data-testid="would-refused">
            {t('moveRefused')}{' '}
            {tested.checks
              .filter((check) => !check.passed)
              .map((check) => (
                <code key={check.check} lang="zxx">
                  {check.code}
                </code>
              ))}
          </p>
          <dl>
            <dt>{t('costTerm')}</dt>
            <dd data-testid="would-cost">
              {tested.cost} {tested.assetId}
            </dd>
          </dl>
          <p>{t('nothingSent')}</p>
        </section>
      ) : null}
    </>
  );
}

function DryRun({ agent, catalogue }: { agent: OwnAgent; catalogue: Catalogue }) {
  const api = useApi();
  const { t } = agentTestRunsCopy.useCopy();
  const tools = agentGuardrailsCopy.useCopy().t;
  const [picked, setTool] = useState(agent.tools[0] ?? '');
  const tool = agent.tools.includes(picked) ? picked : (agent.tools[0] ?? '');
  const [args, setArgs] = useState<Record<string, string>>({});
  const [dry, setDry] = useState<Extract<OwnAgentTestRun, { kind: 'dry_run' }> | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const keys = usePressKeys('own-dry', agent.id);

  async function dryRun() {
    setBusy(true);
    setDry(null);
    setRefused(null);
    const input = Object.fromEntries(Object.entries(args).filter(([, value]) => value !== ''));
    const requestId = keys.next(JSON.stringify([tool, Object.entries(input).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]));
    const res = await api.call(AGENTS_OWN_DRY_RUN, { id: agent.id, requestId, tool, input });
    setBusy(false);
    if (res.ok || refusalCode(res)) keys.settled();
    if (!res.ok) return setRefused(res);
    if (res.data.kind === 'dry_run') setDry(res.data);
  }

  const passed = dry?.checks.filter((check) => check.passed) ?? [];
  const failed = dry?.checks.filter((check) => !check.passed) ?? [];
  return (
    <>
      <Text as="h3" variant="label">
        {t('dryTitle')}
      </Text>
      <p className="lt-muted">{t('dryIntro')}</p>
      <Read resource={catalogue.resource} retry={catalogue.reload}>
        {(offered) => {
          const declared = offered.tools.find((entry) => entry.name === tool);
          return agent.tools.length ? (
            <>
              <Select
                label={t('tool')}
                value={tool}
                onChange={(value) => {
                  setTool(value);
                  setArgs({});
                }}
                options={agent.tools.map((name) => ({ value: name, label: toolWords(tools, name) }))}
              />
              {Object.keys(declared?.shape?.input ?? {}).map((field) => (
                <Field
                  key={`${tool}:${field}`}
                  label={field}
                  hint={declared?.shape?.input[field]}
                  value={args[field] ?? ''}
                  maxLength={4000}
                  onChange={(event) => {
                    setArgs((current) => ({ ...current, [field]: event.target.value }));
                  }}
                />
              ))}
              <Button tone="primary" disabled={busy || !tool} onClick={() => void dryRun()}>
                {t('dryRun')}
              </Button>
            </>
          ) : (
            <p className="lt-muted">{t('noTools')}</p>
          );
        }}
      </Read>
      {refused ? <Answer failed={refused} /> : null}
      {dry ? (
        <section role="region" aria-label={t('dryResult')}>
          <Text as="h3" variant="label">
            {t('dryResult')} · {dry.label}
          </Text>
          <Text as="h4" variant="label">
            {t('checksPassed')}
          </Text>
          <ul aria-label={t('checksPassed')}>
            {passed.map((check) => (
              <li key={check.check} data-check={check.check}>
                {t(`check_${check.check}`)}
              </li>
            ))}
          </ul>
          {failed.length ? (
            <>
              <Text as="h4" variant="label">
                {t('checksFailed')}
              </Text>
              <ul aria-label={t('checksFailed')}>
                {failed.map((check) => (
                  <li key={check.check} data-check={check.check}>
                    {t(`check_${check.check}`)} <code lang="zxx">{check.code}</code>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <dl>
            <dt>{t('effectTerm')}</dt>
            <dd data-testid="dry-effect">
              <Effect effect={dry.effect} checks={dry.checks} />
            </dd>
            <dt>{t('costTerm')}</dt>
            <dd data-testid="dry-cost">
              {dry.cost} {dry.assetId}
            </dd>
          </dl>
          <p>{t('nothingMade')}</p>
        </section>
      ) : null}
    </>
  );
}

const LISTS = ['live', 'test'] as const;

export function RunsPage({ agent, live, focusRun = null }: { agent: OwnAgent; live: ReactNode; focusRun?: string | null }) {
  const { t } = agentTestRunsCopy.useCopy();
  const [list, setList] = useState<(typeof LISTS)[number]>(focusRun ? 'test' : 'live');
  return (
    <TabList
      label={t('runsTabs')}
      tabs={[
        { id: 'live', label: t('liveTab') },
        { id: 'test', label: t('testTab') },
      ]}
      value={list}
      onChange={setList}
    >
      {list === 'live' ? (
        <div role="region" aria-label={t('liveTab')}>
          {live}
        </div>
      ) : (
        <TestRuns agent={agent} focusRun={focusRun} />
      )}
    </TabList>
  );
}

function TestRuns({ agent, focusRun }: { agent: OwnAgent; focusRun: string | null }) {
  const api = useApi();
  const { t } = agentTestRunsCopy.useCopy();
  const tools = agentGuardrailsCopy.useCopy().t;
  const runs = useResource(
    (signal) => api.call(AGENTS_OWN_TEST_RUNS, { id: agent.id, limit: 50 }, { signal }),
    `own-test-runs:${agent.id}`,
  );
  return (
    <Panel title={t('testRunsTitle')}>
      <Read resource={runs.resource} retry={runs.reload}>
        {(rows) => (
          <>
            <DataTable
              label={t('testRunsTitle')}
              headers={[t('colWhen'), t('colKind'), t('colTested'), t('colEffect'), t('colLog'), t('colCost'), t('colLabel')]}
            >
              {rows.map((row) => (
                <tr key={row.id} id={`test-run-${row.id}`} data-run-id={row.id} aria-current={row.id === focusRun ? 'true' : undefined}>
                  <td>
                    <Stamp at={row.createdAt} />
                  </td>
                  <td>{t(`kind_${row.kind}`)}</td>
                  <td>
                    {row.kind === 'engine_run'
                      ? shortAsk(row.ask)
                      : row.kind === 'tool_test'
                        ? moneyToolWords(t, 'money', row.tool)
                        : toolWords(tools, row.tool)}
                  </td>
                  <td>{t(row.kind === 'engine_run' ? `guard_${row.guard.outcome}` : `outcome_${row.effect.kind}`)}</td>
                  <td data-testid="test-run-log">
                    {row.kind === 'engine_run'
                      ? row.log
                          .map((entry) =>
                            entry.step === 'remembered' ? `${t('step_remembered')}: ${entry.text}` : t(`step_${entry.step}`),
                          )
                          .join(' · ')
                      : '—'}
                  </td>
                  <td data-testid="test-run-cost">
                    {row.cost} {row.assetId}
                  </td>
                  <td data-testid="test-run-label">{row.label}</td>
                </tr>
              ))}
            </DataTable>
            {rows.length === 0 ? <p className="lt-muted">{t('testRunsEmpty')}</p> : null}
          </>
        )}
      </Read>
    </Panel>
  );
}

export function AnalyticsPage({ agent }: { agent: OwnAgent }) {
  const api = useApi();
  const { t } = agentTestRunsCopy.useCopy();
  const [includeTest, setIncludeTest] = useState(false);
  const figures = useResource(
    (signal) => api.call(AGENTS_OWN_ANALYTICS, { id: agent.id, includeTest }, { signal }),
    `own-analytics:${agent.id}:${includeTest}`,
  );
  return (
    <Panel title={t('analyticsTitle')} role="region" aria-label={t('analyticsTitle')}>
      <p className="lt-muted">{t('analyticsIntro')}</p>
      <Field label={t('includeTest')} type="checkbox" checked={includeTest} onChange={(event) => setIncludeTest(event.target.checked)} />
      <Read resource={figures.resource} retry={figures.reload}>
        {(view) => (
          <div data-include-test={String(view.includeTest)}>
            <KeyValue
              rows={[
                { label: t('statRuns'), value: <span data-testid="analytics-runs">{view.runs}</span> },
                { label: t('statExecuted'), value: <span data-testid="analytics-executed">{view.executed}</span> },
                { label: t('statRefused'), value: <span data-testid="analytics-refused">{view.refused}</span> },
                { label: t('statFailed'), value: <span data-testid="analytics-failed">{view.failed}</span> },
                {
                  label: t('statTestRuns'),
                  value: <span data-testid="analytics-test-runs">{view.testRuns === null ? '—' : view.testRuns}</span>,
                  note: view.testRuns === null ? t('testLeftOut') : undefined,
                },
                {
                  label: t('statCost'),
                  value: (
                    <span data-testid="analytics-cost">
                      {view.cost} {view.assetId}
                    </span>
                  ),
                },
              ]}
            />
          </div>
        )}
      </Read>
      <p role="note">{t('analyticsParked')}</p>
    </Panel>
  );
}

function MemoryOutcome({ memory }: { memory: NonNullable<Extract<OwnAgentTestRun, { kind: 'engine_run' }>['memory']> }) {
  const { t } = agentTestRunsCopy.useCopy();
  if (memory.outcome === 'refused')
    return (
      <p role="alert" data-testid="memory-outcome">
        {t('memoryRefused')} <code lang="zxx">{memory.code}</code>
      </p>
    );
  return (
    <p role="status" data-testid="memory-outcome">
      {memory.outcome === 'off' ? t('memoryOff') : t('memoryRemembered', { text: memory.text ?? '' })}
    </p>
  );
}
