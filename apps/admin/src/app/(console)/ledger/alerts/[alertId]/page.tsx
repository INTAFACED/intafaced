import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { AlertDetail, AlertFeed } from '@/components/recon-alerts/room';
import { UUID } from '@/lib/recon-alerts/model';
import { readAlertDetail, readAlertFeed } from '@/lib/recon-alerts/read';
import { alertWritesParked, evidenceHash } from '@/lib/recon-alerts/treasury';
import '@/components/desk.css';

export const dynamic = 'force-dynamic';

export default async function ReconciliationAlertPage({ params }: { params: Promise<{ alertId: string }> }) {
  requireModulePage('ledger');
  const founder = await requireFounderPage();
  const { alertId } = await params;
  if (!UUID.test(alertId)) notFound();
  const id = alertId.toLowerCase();
  const [part, feed] = await Promise.all([readAlertDetail(founder, id), readAlertFeed(founder, id)]);
  return (
    <main className="dk-stack" data-testid="recon-alert-page">
      <p>
        <Link href="/ledger/alerts">Reconciliation alerts</Link>
      </p>
      <AlertDetail
        part={part}
        close={{
          founderId: founder.session.userId,
          evidenceHash: part.kind === 'ok' ? evidenceHash(part.data.alert) : null,
          writes: alertWritesParked(founder),
        }}
      />
      <AlertFeed part={feed} />
    </main>
  );
}
