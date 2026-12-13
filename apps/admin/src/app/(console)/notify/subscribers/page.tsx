import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { NotifySubscribersDesk } from '@/components/notify-subscribers-desk';
import { loadSubscriberDesk } from '@/lib/notify/subscribers-server';

export default async function NotifySubscribersPage() {
  requireModulePage('notify');
  const founder = await requireFounderPage();
  return <NotifySubscribersDesk initial={await loadSubscriberDesk(founder, { state: null, noticeId: null })} />;
}
