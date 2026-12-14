import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { NotifyMaintenanceDesk } from '@/components/notify-maintenance-desk';
import { loadMaintenanceDesk } from '@/lib/notify/maintenance-server';

export default async function NotifyMaintenancePage() {
  requireModulePage('notify');
  const founder = await requireFounderPage();
  return <NotifyMaintenanceDesk initial={await loadMaintenanceDesk(founder)} />;
}
