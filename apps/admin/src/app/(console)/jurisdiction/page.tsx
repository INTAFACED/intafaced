import Link from 'next/link';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { ComplianceLive } from '@/components/compliance-live';
import { JurisdictionBoard } from '@/components/jurisdiction-board';
import { loadCompliance } from '@/lib/compliance/server';

export default async function JurisdictionPage() {
  requireModulePage('jurisdiction');
  await requireFounderPage();
  const initial = await loadCompliance();
  return (
    <div className="adm-stack">
      <p>
        <Link href="/compliance/cases">Compliance cases</Link>
      </p>
      <ComplianceLive initial={initial} />
      <JurisdictionBoard />
    </div>
  );
}
