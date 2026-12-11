'use client';

import { useRouter } from 'next/navigation';
import { ControlDesk } from '@/components/control-desk';

export function AlertAccept({
  alertId,
  evidenceHash,
  founderId,
  askBlocked,
}: {
  alertId: string;
  evidenceHash: string;
  founderId: string;
  askBlocked: string | null;
}) {
  const router = useRouter();
  return (
    <div data-testid="alert-accept">
      <ControlDesk
        key={`accept:${alertId}`}
        endpoint="/api/ledger-reconciliation/alerts/accept"
        userId={founderId}
        blockedReason={null}
        formHold={askBlocked}
        action={{
          heading: 'Accept the discrepancy',
          submitLabel: 'Ask a second founder to approve the acceptance',
          needsReason: true,
          reasonLabel: 'Acceptance note (recorded with the alert, 12 to 500 characters)',
          build: (why) => ({ kind: 'ops.reconciliation_alert.accept', alertId, evidenceHash, reason: why }),
        }}
        consequence={`Two different founders must agree: you ask here, a different founder pastes the packet on their own console and approves it, and then you run it. The alert closes as accepted and its evidence is frozen at hash ${evidenceHash}. No balance or freeze changes and nothing is posted to the ledger.`}
        blockedButtonLabel="Accept unavailable"
        onChanged={() => router.refresh()}
      />
    </div>
  );
}
