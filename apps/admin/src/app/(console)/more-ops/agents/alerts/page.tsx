import { AgentsAlertsDesk } from '@/components/agents-alerts-desk';
import '@/components/desk.css';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';

export const dynamic = 'force-dynamic';

export default async function Page() {
  requireModulePage('more-ops');
  const founder = await requireFounderPage();
  return <AgentsAlertsDesk csrf={founder.session.csrf} />;
}
