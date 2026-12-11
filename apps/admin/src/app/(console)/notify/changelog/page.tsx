import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { NotifyChangelogDesk } from '@/components/notify-changelog-desk';
import { loadChangelogDesk } from '@/lib/notify/changelog-server';

export default async function NotifyChangelogPage() {
  requireModulePage('notify');
  const founder = await requireFounderPage();
  return <NotifyChangelogDesk initial={await loadChangelogDesk(founder)} />;
}
