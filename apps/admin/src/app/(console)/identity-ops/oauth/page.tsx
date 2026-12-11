import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { OAuthAppsDesk } from '@/components/oauth-apps-desk';
import { loadOAuthQueue } from '@/lib/oauth-ops/server';

export default async function Page() {
  requireModulePage('identity-ops');
  const founder = await requireFounderPage();
  return <OAuthAppsDesk initial={await loadOAuthQueue(founder, 'pending')} />;
}
