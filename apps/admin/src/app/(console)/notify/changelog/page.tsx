import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { NotifyChangelogDesk } from '@/components/notify-changelog-desk';
import { loadChangelogDesk } from '@/lib/notify/changelog-server';

/**
 * The developer changelog desk (DV-versioning-02, J-developer-18 #4): write an entry under its area, breaking or not, with
 * the day it takes effect, and publish it with a second founder's approval. The first paint is svc-notify's answer.
 */
export default async function NotifyChangelogPage() {
  requireModulePage('notify');
  const founder = await requireFounderPage();
  return <NotifyChangelogDesk initial={await loadChangelogDesk(founder)} />;
}
