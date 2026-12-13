import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { IdentityKeysDesk } from '@/components/identity-keys-desk';
import { loadKeys } from '@/lib/identity-ops/keys-server';

export default async function Page() {
  requireModulePage('identity-ops');
  const founder = await requireFounderPage();
  return <IdentityKeysDesk initial={await loadKeys(founder)} userId={founder.session.userId} />;
}
