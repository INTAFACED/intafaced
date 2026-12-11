import Link from 'next/link';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { LedgerOps } from '@/components/ledger-ops';
import { LedgerLookup } from '@/components/ledger-lookup';
import '@/components/desk.css';
import { LedgerDesk } from '@/components/ledger-desk';
import { ReconciliationControls } from '@/components/reconciliation-controls';
import { PayHaltsDesk } from '@/components/pay-halts-desk';
import { readConsoleStatus } from '@/lib/console-status';
import { readFreeze } from '@/lib/control-plane-client';
import { loadPayHalts } from '@/lib/pay-halts/server';
import { treasuryUnconfigured } from '@/lib/ledger/reconciliation-server';
import { ledgerQueryFromParams } from '@/lib/search/cross-search';

export default async function LedgerOpsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  requireModulePage('ledger');
  const founder = await requireFounderPage();
  const status = readConsoleStatus();
  const initial = ledgerQueryFromParams(await searchParams);
  const [{ freeze: initialFreeze, readAt: initialReadAt }, halts] = await Promise.all([
    readFreeze().then((freeze) => ({ freeze, readAt: new Date().toISOString() })),
    loadPayHalts(founder),
  ]);
  return (
    <div className="adm-stack">
      <LedgerOps treasury={status.treasury} initialFreeze={initialFreeze} initialReadAt={initialReadAt} userId={founder.session.userId} />
      <LedgerDesk userId={founder.session.userId} />
      <LedgerLookup key={initial ? JSON.stringify(initial) : ''} initial={initial} userId={founder.session.userId} />
      <ReconciliationControls treasuryParked={treasuryUnconfigured()} userId={founder.session.userId} />
      <PayHaltsDesk initial={halts} userId={founder.session.userId} />
      <p>
        <Link href="/restore">Joint restore</Link>
      </p>
      <p>
        <Link href="/ledger/alerts" data-testid="recon-alerts-link">
          Reconciliation alerts
        </Link>
      </p>
      <p>
        <Link href="/ledger/treasury" data-testid="treasury-link">
          Treasury: builder-fee recon
        </Link>
      </p>
    </div>
  );
}
