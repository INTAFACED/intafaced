'use client';

import { useState } from 'react';
import { tradeOpsAction } from '@/lib/trade-ops/client';
import { utcSecond } from '@/lib/trade-ops/builder-account-model';
import { NO_RECOVERY_WARNING, type BuilderRecoveryView } from '@/lib/trade-ops/builder-recovery-model';
import type { Outcome } from '@/lib/trade-ops/outcome';
import { OutcomeNotice } from './outcome-notice';

/** The founder's record of how our builder address is recovered if the passkey is lost (J-ops-console-28 #4). */
export function BuilderRecovery({ initial }: { initial: BuilderRecoveryView }) {
  const [view, setView] = useState(initial);
  const [method, setMethod] = useState('');
  const [testedAt, setTestedAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome<BuilderRecoveryView> | null>(null);
  const r = view.record;

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    const out = await tradeOpsAction<BuilderRecoveryView>('builder-recovery', body);
    setOutcome(out);
    if (out.kind === 'ok') {
      setView(out.data);
      setMethod('');
      setTestedAt('');
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-fg-2">
        Our builder address{' '}
        <span className="font-mono text-xs" data-testid="builder-recovery-address">
          {view.builder}
        </span>{' '}
        receives our builder fees and is approved with the founder&apos;s passkey.
      </p>
      {r ? (
        <section
          data-testid="builder-recovery"
          data-state="recorded"
          data-record={r.id}
          aria-label="Recovery in force"
          className="flex flex-col gap-2"
        >
          <h2 className="text-sm font-medium text-fg">How the address is recovered if the passkey is lost</h2>
          <p data-field="method" className="whitespace-pre-wrap text-sm text-fg">
            {r.method}
          </p>
          <dl className="grid gap-x-4 gap-y-1 text-sm md:grid-cols-[max-content_1fr]">
            <dt className="text-fg-2">Last tested</dt>
            <dd data-field="last-tested" data-at={r.lastTestedAt} className="if-num">
              {utcSecond(r.lastTestedAt)}
            </dd>
            <dt className="text-fg-2">Recorded by</dt>
            <dd data-field="recorded-by" className="if-num text-xs">
              {r.recordedBy}
            </dd>
            <dt className="text-fg-2">Recorded</dt>
            <dd data-field="recorded-at" className="if-num">
              {utcSecond(r.recordedAt)}
            </dd>
          </dl>
          <div>
            <button
              type="button"
              className="adm-btn"
              data-testid="builder-recovery-withdraw"
              disabled={busy}
              onClick={() => void send({ action: 'withdraw', recordId: r.id })}
            >
              Withdraw: this recovery no longer works
            </button>
          </div>
        </section>
      ) : (
        <p role="alert" data-testid="builder-recovery" data-state="none" className="text-sm font-medium text-warn">
          {NO_RECOVERY_WARNING}
        </p>
      )}

      <form
        data-testid="builder-recovery-form"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send({ action: 'record', method, lastTestedAt: testedAt ? `${testedAt}:00Z`.slice(0, 20) : '' });
        }}
      >
        <h2 className="text-sm font-medium text-fg">{r ? 'Record a new test or a changed recovery' : 'Record the recovery'}</h2>
        <label className="flex flex-col gap-1 text-sm">
          How the builder address is recovered if the passkey is lost
          <textarea className="adm-input" name="method" rows={3} value={method} onChange={(e) => setMethod(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          When that recovery was last tested (UTC)
          <input
            className="adm-input"
            type="datetime-local"
            name="lastTestedAt"
            value={testedAt}
            onChange={(e) => setTestedAt(e.target.value)}
          />
        </label>
        <div>
          <button type="submit" className="adm-btn" data-tone="primary" disabled={busy}>
            Record
          </button>
        </div>
      </form>
      {outcome ? <OutcomeNotice outcome={outcome} doneText="Recorded" /> : null}
    </div>
  );
}
