import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { NotifyIncidentsDesk } from '@/components/notify-incidents-desk';
import { loadIncidentDesk } from '@/lib/notify/incidents-server';

export default async function NotifyIncidentsPage() {
  requireModulePage('notify');
  const founder = await requireFounderPage();
  return <NotifyIncidentsDesk initial={await loadIncidentDesk(founder)} />;
}
