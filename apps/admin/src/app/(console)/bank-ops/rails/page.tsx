import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { RailsDeskView } from '@/components/bank-rails/desk';
import { readRailsDesk } from '@/lib/bank-rails/read';
import '@/components/desk.css';

export const dynamic = 'force-dynamic';

export default async function BankRailsPage() {
  requireModulePage('bank-ops');
  const founder = await requireFounderPage();
  return (
    <main className="dk-stack">
      <RailsDeskView desk={await readRailsDesk(founder)} />
    </main>
  );
}
