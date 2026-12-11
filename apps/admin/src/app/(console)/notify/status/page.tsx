import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { NotifyStatusDesk } from '@/components/notify-status-desk';
import { loadStatusDesk } from '@/lib/notify/status-server';

export default async function NotifyStatusPage() {
  requireModulePage('notify');
  const founder = await requireFounderPage();
  return <NotifyStatusDesk initial={await loadStatusDesk(founder)} />;
}
