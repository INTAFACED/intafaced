import { useState } from 'react';
import {
  NO_LIMIT,
  OWN_AGENT_LIMITS,
  ownAgentLimitsStepUpFields,
  type OwnAgentLimit,
  type OwnAgentLimitValues,
} from '@intafaced/contracts/agent-limits-step-up';
import { Button } from '@intafaced/ui/lit';
import type { ApiResult } from '../../../shared/api';
import { StepUpConfirm } from '../../money';
import { agentBuilderCopy } from '../agent-builder-copy';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

/** What a change asks for beside what stands now, in the fee asset. */
export type LimitsChange = { asset: string; stands: OwnAgentLimitValues; to: OwnAgentLimitValues };

type Ask<I> = { input: I; change: LimitsChange; said: 'looserNotTaken' | 'looserUnchecked' | null };

/**
 * Saves limits. A looser one is refused without the person's confirmation: `ask` then holds that change until they
 * confirm it, which sends the same values again. `read` looks up what stands now, since another window can change it.
 */
export function useLimitsSave<I extends object, T>({
  send,
  read,
  onSaved,
}: {
  send: (input: I & { stepUpApprovalId?: string }) => Promise<ApiResult<T>>;
  read: (input: I) => Promise<ApiResult<LimitsChange>>;
  onSaved: (data: T) => void;
}) {
  const [ask, setAsk] = useState<Ask<I> | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  async function save(input: I, stepUpApprovalId?: string) {
    setBusy(true);
    setSaved(false);
    setRefused(null);
    const res = await send(stepUpApprovalId ? { ...input, stepUpApprovalId } : input);
    const required = !res.ok && res.code === 'identity.step_up_required';
    const unchecked = !res.ok && res.code === 'identity.step_up_unavailable';
    const change = required || unchecked ? await read(input) : null;
    setBusy(false);
    setAsk(
      change?.ok ? { input, change: change.data, said: unchecked ? 'looserUnchecked' : stepUpApprovalId ? 'looserNotTaken' : null } : null,
    );
    if (res.ok) {
      setSaved(true);
      onSaved(res.data);
    } else if (!change) setRefused(res);
    else if (!change.ok) setRefused(change);
  }

  return {
    save,
    saved,
    busy,
    refused,
    ask,
    confirmed: (stepUpApprovalId: string) => void (ask && save(ask.input, stepUpApprovalId)),
    drop: () => setAsk(null),
    edited: () => setSaved(false),
    clear: () => setRefused(null),
  };
}

const LIMIT_WORDS = {
  perSessionCap: 'cap',
  perCall: 'perCall',
  perSession: 'perSession',
  perPeriod: 'perMonth',
  hardLimit: 'hardLimit',
} as const satisfies Record<OwnAgentLimit, string>;

/** Each limit the change moves, from what stands to what was asked, and the person's confirmation of exactly that. */
export function LooserLimit({
  agentId,
  ask: { change, said },
  busy,
  onApproved,
  onCancel,
}: {
  agentId: string;
  ask: Ask<unknown>;
  busy: boolean;
  onApproved: (stepUpApprovalId: string) => void;
  onCancel: () => void;
}) {
  const { t } = agentBuilderCopy.useCopy();
  const { asset, stands, to } = change;
  /** Without these three an agent spends nothing, so its first ones are asked about in their own words. */
  const first = Boolean(to.perPeriod) && !stands.perPeriod;
  const shown = (value: string | null | undefined) => (value && value !== NO_LIMIT ? `${value} ${asset}` : t('looserNotSet'));
  return (
    <div className="lt-stack" data-testid="own-agent__looser">
      <ul>
        {OWN_AGENT_LIMITS.filter((limit) => to[limit] && to[limit] !== stands[limit]).map((limit) => (
          <li key={limit}>
            {t(first ? 'firstLimit' : 'looserChange', {
              limit: t(LIMIT_WORDS[limit]),
              from: shown(stands[limit]),
              to: shown(to[limit]),
            })}
          </li>
        ))}
      </ul>
      {said ? (
        <p className="lt-refusal" role="alert">
          {t(said)}
        </p>
      ) : null}
      <StepUpConfirm
        request={() => ({
          scope: 'agents.step_up.own.limits',
          purpose: 'own.limits',
          target: agentId,
          fields: ownAgentLimitsStepUpFields(agentId, stands, to),
        })}
        words={{
          why: t(first ? 'firstLimitsWhy' : 'looserWhy'),
          code: t('stepUpCode'),
          codeHint: t('stepUpCodeHint'),
          codeShort: t('stepUpCodeShort'),
          noFactor: t('stepUpNoFactor'),
        }}
        disabled={busy}
        onApproved={onApproved}
      />
      <Button tone="secondary" disabled={busy} onClick={onCancel}>
        {t('looserCancel')}
      </Button>
    </div>
  );
}
