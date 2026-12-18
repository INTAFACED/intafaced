'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import { ControlDesk, type ControlAction } from '@/components/control-desk';
import { REASON_MAX, REASON_MIN } from '@/lib/approval-fields';
import type { DisputeResolution } from '@/lib/desk/approval-packet';
import { useKept } from '@/lib/hooks/use-kept';
import { useResource } from '@/lib/hooks/use-resource';
import { onJudgeWallets, readJudgeWallets, signRuling, type JudgeWallet } from '@/lib/judge-wallet';
import { rowText } from '@/lib/ops-desk/actions-model';
import {
  evidenceLines,
  fetchDisputeFile,
  rulingStep,
  type ContractRuling,
  type DisputeCase,
  type DisputeFile,
} from '@/lib/ops-desk/dispute-ruling';
import type { Row } from '@/lib/ops-desk/types';
import './desk.css';

const OUTCOME: Record<DisputeResolution, { label: string; coins: string }> = {
  release: { label: 'Pay the buyer', coins: 'The coins go to the buyer' },
  refund: { label: 'Return to the seller', coins: 'The coins go back to the seller' },
};

function Evidence({ dispute }: { dispute: DisputeCase }) {
  return (
    <section className="dk-stack" data-testid="dispute-evidence" aria-label="Evidence">
      <h4>Evidence</h4>
      {dispute.evidence.length === 0 && <p className="dk-muted">Neither person has added any evidence.</p>}
      {dispute.evidence.map((e) => (
        <div key={e.seq} className="adm-callout">
          <p className="dk-muted">
            From {e.submittedBy ?? 'an unrecorded person'}
            {e.submittedAt === null ? '' : `, ${e.submittedAt}`}
          </p>
          {evidenceLines(e.item).map((line, i) => (
            <p key={i}>{line}</p>
          ))}
        </div>
      ))}
    </section>
  );
}

function RuleForm({ dispute, userId, onChanged }: { dispute: DisputeCase; userId: string; onChanged: () => void }) {
  const [choice, setChoice] = useState<DisputeResolution>('release');
  const copy = OUTCOME[choice];
  const action: ControlAction = {
    heading: `Rule: ${copy.label.toLowerCase()}`,
    submitLabel: `Ask a second person to approve: ${copy.label.toLowerCase()}`,
    needsReason: true,
    reasonLabel: `Why (both people in the dispute can read this, ${REASON_MIN} to ${REASON_MAX} characters)`,
    build: (reason) => ({ kind: 'p2p.dispute.resolve', tradeId: dispute.tradeId, disputeId: dispute.id, resolution: choice, reason }),
    danger: true,
  };
  return (
    <>
      <div className="dk-row" role="group" aria-label="Who gets the coins">
        {(Object.keys(OUTCOME) as DisputeResolution[]).map((o) => (
          <button key={o} type="button" className="adm-btn" aria-pressed={choice === o} onClick={() => setChoice(o)}>
            {OUTCOME[o].label}
          </button>
        ))}
      </div>
      <ControlDesk
        key={`${dispute.id}:${choice}`}
        endpoint="/api/p2p-ops/ruling"
        userId={userId}
        blockedReason={null}
        action={action}
        consequence={`${copy.coins}. A ruling cannot be changed here once it is recorded. Two different people must agree to it; then two support judges sign it, each with their own wallet, and the contract pays.`}
        blockedButtonLabel="Ruling unavailable"
        onChanged={onChanged}
      />
    </>
  );
}

function SignRuling({ contract, onChanged }: { contract: ContractRuling; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const wallets = useSyncExternalStore(onJudgeWallets, readJudgeWallets, readJudgeWallets);
  const lock = useRef(false);
  const { call, ruling, signedBy } = contract;
  if (call === null || ruling === null) return null;
  async function sign(wallet: JudgeWallet) {
    if (lock.current || call === null) return;
    lock.current = true;
    setBusy(true);
    setNote(null);
    try {
      const signed = await signRuling(wallet.provider, call);
      setNote(signed.ok ? `Signed. Transaction ${signed.hash}.` : signed.why);
      onChanged();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="dk-stack" data-testid="dispute-sign">
      <h4>Sign the ruling: {OUTCOME[ruling].label.toLowerCase()}</h4>
      <p data-testid="dispute-signed-by">
        {signedBy === null
          ? 'No judge has signed yet. Two different judges must sign before the contract pays.'
          : `Signed by judge ${signedBy}. One more judge must sign, from a different wallet.`}
      </p>
      {wallets.length === 0 ? (
        <p className="dk-why" data-testid="dispute-no-wallet">
          This browser has no wallet. Open this page in the browser that holds your judge wallet.
        </p>
      ) : (
        <div className="dk-row">
          {wallets.map((w) => (
            <button key={w.id} type="button" className="adm-btn" data-tone="danger" disabled={busy} onClick={() => void sign(w)}>
              {busy ? 'Waiting for your wallet…' : `Sign with ${w.name}`}
            </button>
          ))}
        </div>
      )}
      {note && (
        <p className="dk-why" role="status" data-testid="dispute-sign-note">
          {note}
        </p>
      )}
    </div>
  );
}

export function DisputeRuling({ row, userId, onChanged }: { row: Row; userId: string; onChanged: () => void }) {
  const tradeId = rowText(row, 'tradeId');
  return tradeId === null ? null : <RulingCase key={tradeId} tradeId={tradeId} userId={userId} onChanged={onChanged} />;
}

const readCase = async (tradeId: string, signal: AbortSignal): Promise<{ file: DisputeFile | null }> => ({
  file: await fetchDisputeFile(tradeId, signal),
});

function RulingCase({ tradeId, userId, onChanged }: { tradeId: string; userId: string; onChanged: () => void }) {
  const { resource, reload: again } = useResource((signal) => readCase(tradeId, signal), tradeId);
  const read = useKept(resource.status === 'ready' ? resource.data : null);
  if (read === null) return <p className="dk-muted">Reading the case and its escrow…</p>;
  const { file } = read;
  if (file === null || !file.ok) {
    return (
      <div className="adm-callout" data-tone="warn" data-testid="dispute-file-failed">
        <strong>{file === null ? 'The case could not be read' : file.refusal.title}</strong>
        <p>{file === null ? 'The console could not reach its own server. Nothing is shown rather than a guess.' : file.refusal.body}</p>
        <button type="button" className="adm-btn" onClick={again}>
          Read it again
        </button>
      </div>
    );
  }
  const { dispute, contract } = file;
  const step = rulingStep(contract);
  return (
    <div className="dk-stack" data-testid="dispute-ruling">
      <Evidence dispute={dispute} />
      {contract && (
        <p className="dk-muted" data-testid="dispute-deal">
          The escrow contract holds the coins: deal {contract.dealId} on chain {contract.network}, judge contract{' '}
          {contract.judge ?? 'not named'}.
        </p>
      )}
      {step === 'ledger' && (
        <p className="dk-muted" data-testid="dispute-ledger">
          INTAFACED’s ledger holds this order’s coins, not a contract. Ruling on it is not offered from this page.
        </p>
      )}
      {step === 'not_disputed' && (
        <p className="dk-muted">The contract does not show this deal as disputed, so there is nothing to rule on.</p>
      )}
      {step === 'done' && contract && (
        <p data-testid="dispute-paid">
          The contract has paid: {contract.state === 'released' ? 'the buyer has the coins' : 'the seller has the coins back'}. The order is
          closed.
        </p>
      )}
      {step === 'rule' && <RuleForm dispute={dispute} userId={userId} onChanged={again} />}
      {step === 'sign' && contract && <SignRuling contract={contract} onChanged={again} />}
      {step === 'done' && (
        <button type="button" className="adm-btn" onClick={onChanged}>
          Read the list again
        </button>
      )}
    </div>
  );
}
