import { useState } from 'react';
import { ChooseField, Fail, Fields, Key, Lines, Note, Panel, PanelKeys, PLine, StatusWord, TextField, UnitField } from '@intafaced/ui/app';
import type { OwnAgent } from '@intafaced/contracts/agents-own';
import { AGENTS_OWN_PAUSE, AGENTS_OWN_STATUS } from '@intafaced/contracts/agents-own-procedures';
import {
  OWN_AGENTS_PLAN_SAVE,
  OWN_AGENTS_PLAN_START,
  OWN_AGENTS_PLAN_STOP,
  OWN_AGENTS_RESULTS,
  type OwnAgentRules,
} from '@intafaced/contracts/trade-own-agents-procedures';
import { useApi } from '../../session';
import { useTradingAddress, WalletBar } from '../../trade';
import { num } from '../../../data/figures';
import { AppScope } from '../../../shared/app-system';
import { useResource } from '../../../shared/resource';
import { agentTradingCopy } from './agent-trading-copy';
import { AppFailure, AppRead, PressKey, type Failed } from './app-parts';
import { stateOf, TRADING_TEMPLATES } from './fleet';
import { agentsHomeCopy } from './agents-home-copy';

type Draft = Record<'base' | 'lower' | 'upper' | 'grids' | 'perGrid' | 'amount' | 'distancePct', string> & {
  every: 'hourly' | 'daily' | 'weekly';
  targets: { asset: string; percent: string }[];
};
const EVERY = ['hourly', 'daily', 'weekly'] as const;
const BLANK: Draft = {
  base: '',
  lower: '',
  upper: '',
  grids: '',
  perGrid: '',
  amount: '',
  distancePct: '',
  every: 'daily',
  targets: [{ asset: '', percent: '' }],
};
const draftOf = (rules: OwnAgentRules): Draft => ({
  ...BLANK,
  ...rules,
  grids: rules.kind === 'grid' ? String(rules.grids) : '',
  targets: rules.kind === 'rebalance' ? rules.targets : BLANK.targets,
});

const WORDS = {
  'agents.plan_field_invalid': 'code_field',
  'agents.plan_order_too_small': 'code_small',
  'agents.plan_running': 'code_running',
  'agents.plan_unset': 'code_unset',
  'agents.plan_not_permitted': 'code_permitted',
  'agents.allowance_unset': 'code_allowance',
  'agents.allowance_not_signed': 'code_allowance',
  'agents.allowance_ended': 'code_allowance',
  'agents.allowance_revoked': 'code_allowance',
  'agents.allowance_exceeded': 'code_exceeded',
  'agents.agent.paused': 'code_paused',
  'agents.agent.quarantined': 'code_disabled',
  'agents.agent.disabled_by_kind': 'code_disabled',
  'agents.order_market_unknown': 'code_market',
  'agents.identity.owner_frozen_self': 'code_frozen',
  'trade.protection_agent_unapproved': 'code_approve',
  'trade.bots_paused_by_platform': 'code_platform',
} as const;
const worded = (code: string | null | undefined) => (code && code in WORDS ? WORDS[code as keyof typeof WORDS] : null);

export function AgentTrading({ agent }: { agent: OwnAgent }) {
  return TRADING_TEMPLATES[agent.template]?.kind === 'stop' ? <GuardTrading agent={agent} /> : <Trading agent={agent} owner={null} />;
}

function GuardTrading({ agent }: { agent: OwnAgent }) {
  return <Trading agent={agent} owner={useTradingAddress()} />;
}

function Trading({ agent, owner }: { agent: OwnAgent; owner: string | null }) {
  const api = useApi();
  const home = agentsHomeCopy.useCopy();
  const { t } = agentTradingCopy.useCopy();
  const kind = TRADING_TEMPLATES[agent.template]?.kind ?? null;
  const read = useResource(async (signal) => {
    const [status, results] = await Promise.all([
      api.call(AGENTS_OWN_STATUS, { id: agent.id }, { signal }),
      api.call(OWN_AGENTS_RESULTS, { agentIds: [agent.id] }, { signal }),
    ]);
    if (!status.ok) return status;
    if (!results.ok && results.code !== 'trade.user_venue_off') return results;
    return { ok: true as const, data: { status: status.data.status, result: results.ok ? (results.data.agents[0] ?? null) : null } };
  }, `agent-trading:${agent.id}`);
  const [typed, setTyped] = useState<Draft | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const data = read.resource.status === 'ready' ? read.resource.data : null;
  const plan = data?.result?.plan ?? null;
  const draft = typed ?? (plan ? draftOf(plan.rules) : BLANK);
  const set = (patch: Partial<Draft>) => setTyped({ ...draft, ...patch });

  async function act(steps: () => Promise<Failed | null>) {
    if (busy) return;
    setBusy(true);
    setRefused(null);
    const failed = await steps();
    setBusy(false);
    setRefused(failed);
    read.reload();
  }
  const pause = (paused: boolean) =>
    act(async () => {
      const res = await api.call(AGENTS_OWN_PAUSE, { id: agent.id, paused });
      return res.ok ? null : res;
    });
  const stop = () =>
    act(async () => {
      const res = await api.call(OWN_AGENTS_PLAN_STOP, { agentId: agent.id });
      return res.ok ? null : res;
    });
  const start = (rules: OwnAgentRules) =>
    act(async () => {
      if (typed || !plan) {
        const saved = await api.call(OWN_AGENTS_PLAN_SAVE, { agentId: agent.id, planId: crypto.randomUUID(), rules });
        if (!saved.ok) return saved;
        setTyped(null);
      }
      const started = await api.call(OWN_AGENTS_PLAN_START, { agentId: agent.id });
      return started.ok ? null : started;
    });

  const asset = data?.result?.asset ?? 'USDC';
  const rules = kind === null ? null : rulesOf(kind, draft, owner);
  const running = plan?.status === 'running';
  const state = data ? stateOf({ status: data.status, result: data.result ?? 'none' }) : null;
  const refusal = refused ? worded(refused.code ?? refused.message) : null;
  const waiting = running ? worded(plan.lastCode) : null;
  return (
    <div>
      <AppScope label={t('title')}>
        <Panel
          surface="ledger"
          title={t('title')}
          action={state ? <StatusWord tone={state === 'running' ? 'live' : 'plain'}>{home.t(`state_${state}`)}</StatusWord> : undefined}
        >
          <AppRead resource={read.resource} retry={read.reload}>
            {() => (
              <>
                {kind === null ? (
                  <Note name={t('noRules')} sub={t('noRulesSub')} />
                ) : running && plan ? (
                  <Lines lines={ruleLines(t, plan.rules, asset)} />
                ) : (
                  <RuleFields kind={kind} draft={draft} set={set} asset={asset} owner={owner} />
                )}
                {waiting ? <Note name={t('waiting')} sub={t(waiting)} /> : null}
                {refused ? refusal ? <Fail name={t(refusal)} /> : <AppFailure result={refused} /> : null}
                <PanelKeys>
                  {kind === null ? null : running ? (
                    <PressKey off={busy} onPress={() => void stop()}>
                      {t('stop')}
                    </PressKey>
                  ) : (
                    <PressKey lime off={busy || rules === null} onPress={rules ? () => void start(rules) : undefined}>
                      {t('start')}
                    </PressKey>
                  )}
                  {state === 'paused' ? (
                    <PressKey off={busy} onPress={() => void pause(false)}>
                      {t('resume')}
                    </PressKey>
                  ) : (
                    <Key variant="grey" aria-disabled={busy || state === 'disabled' || undefined} onClick={() => void pause(true)}>
                      {t('pause')}
                    </Key>
                  )}
                </PanelKeys>
                <PLine>{kind === 'stop' ? t('pauseStop') : t('pauseNote')}</PLine>
              </>
            )}
          </AppRead>
        </Panel>
      </AppScope>
    </div>
  );
}

function rulesOf(kind: OwnAgentRules['kind'], d: Draft, owner: string | null): OwnAgentRules | null {
  const full = (...values: string[]) => values.every((value) => value.trim() !== '');
  switch (kind) {
    case 'grid': {
      const grids = /^\d{1,2}$/.test(d.grids.trim()) ? Number(d.grids) : 0;
      return full(d.base, d.lower, d.upper, d.perGrid) && grids >= 2 && grids <= 50
        ? { kind, base: d.base, lower: d.lower, upper: d.upper, grids, perGrid: d.perGrid }
        : null;
    }
    case 'dca':
      return full(d.base, d.amount) ? { kind, base: d.base, amount: d.amount, every: d.every } : null;
    case 'rebalance': {
      const targets = d.targets.filter((target) => target.asset.trim() || target.percent.trim());
      return targets.length > 0 && targets.every((target) => full(target.asset, target.percent)) ? { kind, targets, every: d.every } : null;
    }
    case 'stop':
      return owner && full(d.distancePct) ? { kind, owner, distancePct: d.distancePct } : null;
  }
}

type T = ReturnType<typeof agentTradingCopy.useCopy>['t'];
function ruleLines(t: T, rules: OwnAgentRules, asset: string) {
  const price = (value: string) => `${num.exactPrice(value)} ${asset}`;
  switch (rules.kind) {
    case 'grid':
      return [
        { label: t('coin'), value: rules.base },
        { label: t('range'), value: t('rangeValue', { lower: num.exactPrice(rules.lower), upper: price(rules.upper) }) },
        { label: t('grids'), value: num.count(rules.grids) },
        { label: t('perGrid'), value: price(rules.perGrid) },
      ];
    case 'dca':
      return [
        { label: t('coin'), value: rules.base },
        { label: t('amount'), value: price(rules.amount) },
        { label: t('every'), value: t(`every_${rules.every}`) },
      ];
    case 'rebalance':
      return [
        ...rules.targets.map((target) => ({ label: target.asset, value: `${num.exact(target.percent)}%` })),
        { label: t('every'), value: t(`every_${rules.every}`) },
      ];
    case 'stop':
      return [{ label: t('distance'), value: `${num.exact(rules.distancePct)}%` }];
  }
}

function RuleFields({
  kind,
  draft,
  set,
  asset,
  owner,
}: {
  kind: OwnAgentRules['kind'];
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  asset: string;
  owner: string | null;
}) {
  const { t } = agentTradingCopy.useCopy();
  const coin = (
    <TextField
      label={t('coin')}
      hint={t('coinHint')}
      placeholder="BTC"
      autoComplete="off"
      maxLength={16}
      value={draft.base}
      onChange={(event) => set({ base: event.target.value.toUpperCase() })}
    />
  );
  const every = (
    <ChooseField
      label={t('every')}
      value={draft.every}
      onChange={(value) => set({ every: value as Draft['every'] })}
      options={EVERY.map((value) => ({ value, label: t(`every_${value}`) }))}
      chevron
    />
  );
  if (kind === 'grid')
    return (
      <div className="app-agentrules">
        <Fields two>
          {coin}
          <TextField
            label={t('grids')}
            hint={t('gridsHint')}
            inputMode="numeric"
            autoComplete="off"
            maxLength={2}
            value={draft.grids}
            onChange={(event) => set({ grids: event.target.value })}
          />
          <UnitField label={t('lower')} hint={t('lowerHint')} unit={asset} value={draft.lower} onChange={(lower) => set({ lower })} />
          <UnitField label={t('upper')} hint={t('upperHint')} unit={asset} value={draft.upper} onChange={(upper) => set({ upper })} />
          <UnitField
            label={t('perGrid')}
            hint={t('perGridHint')}
            unit={asset}
            value={draft.perGrid}
            onChange={(perGrid) => set({ perGrid })}
          />
        </Fields>
      </div>
    );
  if (kind === 'dca')
    return (
      <div className="app-agentrules">
        <Fields two>
          {coin}
          <UnitField label={t('amount')} hint={t('amountHint')} unit={asset} value={draft.amount} onChange={(amount) => set({ amount })} />
          {every}
        </Fields>
      </div>
    );
  if (kind === 'rebalance')
    return (
      <div className="app-agentrules">
        <Fields two>
          {draft.targets.flatMap((target, i) => {
            const change = (patch: Partial<typeof target>) =>
              set({ targets: draft.targets.map((row, j) => (j === i ? { ...row, ...patch } : row)) });
            return [
              <TextField
                key={`coin-${i}`}
                label={t('coinN', { n: String(i + 1) })}
                autoComplete="off"
                maxLength={16}
                value={target.asset}
                onChange={(event) => change({ asset: event.target.value.toUpperCase() })}
              />,
              <UnitField
                key={`share-${i}`}
                label={t('shareN', { n: String(i + 1) })}
                hint={i === 0 ? t('shareHint', { asset }) : ''}
                unit="%"
                value={target.percent}
                onChange={(percent) => change({ percent })}
              />,
            ];
          })}
          {every}
        </Fields>
        {draft.targets.length < 10 ? (
          <div>
            <PressKey onPress={() => set({ targets: [...draft.targets, { asset: '', percent: '' }] })}>{t('addCoin')}</PressKey>
          </div>
        ) : null}
      </div>
    );
  return (
    <div className="app-agentrules">
      <Fields>
        <UnitField
          label={t('distance')}
          hint={t('distanceHint')}
          unit="%"
          value={draft.distancePct}
          onChange={(distancePct) => set({ distancePct })}
        />
      </Fields>
      {owner ? null : (
        <>
          <PLine>{t('connectWallet')}</PLine>
          <WalletBar />
        </>
      )}
    </div>
  );
}
