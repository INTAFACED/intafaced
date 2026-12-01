import { useId, useState } from 'react';
import { Button, Radio, StatusNote } from '@intafaced/ui/lit';
import { fetchReceiveRule, setReceiveRule, useSession, type ReceiveRule, type StrangerRule as Rule } from './deps';
import { payCopy } from './copy';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { keyOf } from '../../shared/object-key';
import { useWrittenOver } from '../../shared/written-over';
import { useKept } from '../../shared/kept';

type Loaded = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; rule: ReceiveRule };

/**
 * Receive's rule for payments from people not in the customer's contacts (PP-money-balance-05, J-pay-03 #5): paid into
 * the balance, or held for them to accept or deny on Pay. "Not in your contacts" is someone you have never paid. The
 * choice is the bank's, read back from it; a release period the owner has not published refuses "hold" and says so.
 */
export function StrangerRule() {
  const { api } = useSession();
  // The read keeps showing its last answer while it runs again; a choice the bank stored shows until the next read lands.
  const read = useResource(
    async (signal): Promise<ApiResult<Loaded>> => {
      const outcome = await fetchReceiveRule(api, signal);
      return { ok: true, data: outcome.kind === 'ok' ? { status: 'ready', rule: outcome.data } : { status: 'failed' } };
    },
    `pay:receive-rule:${keyOf(api)}`,
  );
  const last = useKept(read.resource.status === 'ready' ? read.resource.data : null);
  const [loaded, setLoaded] = useWrittenOver<Loaded | null, Loaded>(last, last ?? { status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const name = useId();
  const titleId = useId();

  async function choose(next: Rule) {
    if (busy || loaded.status !== 'ready' || loaded.rule.strangers === next) return;
    const before = loaded.rule;
    // The choice shows at once while the bank stores it; a refusal puts the stored one back and says why.
    setLoaded({ status: 'ready', rule: { ...before, strangers: next } });
    setBusy(true);
    setProblem(null);
    const outcome = await setReceiveRule(api, next);
    setBusy(false);
    if (outcome.kind === 'ok') return setLoaded({ status: 'ready', rule: outcome.data });
    setLoaded({ status: 'ready', rule: before });
    setProblem(
      outcome.kind === 'refused' && outcome.code === 'bank.stranger_hold_period_unset'
        ? payCopy.t('Stranger hold unset')
        : payCopy.t('Stranger rule failed'),
    );
  }

  const rule = loaded.status === 'ready' ? loaded.rule : null;
  return (
    <fieldset className="lt-stack" data-testid="stranger-rule" aria-labelledby={titleId} disabled={busy || !rule}>
      <legend id={titleId}>{payCopy.t('Payments from people not in your contacts')}</legend>
      <p className="lt-hint">{payCopy.t('Stranger rule hint')}</p>
      {loaded.status === 'failed' ? (
        <StatusNote tone="error" actions={<Button onClick={read.reload}>{payCopy.t('Retry')}</Button>}>
          {payCopy.t('Stranger rule load failed')}
        </StatusNote>
      ) : null}
      <Radio name={name} checked={rule?.strangers === 'pay_in'} onSelect={() => void choose('pay_in')}>
        {payCopy.t('Pay them into my balance')}
      </Radio>
      <Radio name={name} checked={rule?.strangers === 'hold'} onSelect={() => void choose('hold')}>
        {payCopy.t('Hold for me to accept')}
      </Radio>
      {rule?.strangers === 'hold' && rule.holdDays !== null ? (
        <p className="lt-hint" data-testid="stranger-hold-days">
          {payCopy.t('Stranger hold days {n}', { n: String(rule.holdDays) })}
        </p>
      ) : null}
      {rule && rule.holdDays === null ? <p className="lt-hint">{payCopy.t('Stranger hold unset')}</p> : null}
      {problem ? <StatusNote tone="error">{problem}</StatusNote> : null}
    </fieldset>
  );
}
