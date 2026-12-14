import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { NotifyNoticesDesk } from '@/components/notify-notices-desk';
import { loadNoticesDesk } from '@/lib/notify/notices-server';

export default async function NotifyNoticesPage() {
  requireModulePage('notify');
  const founder = await requireFounderPage();
  return <NotifyNoticesDesk initial={await loadNoticesDesk(founder)} />;
}
