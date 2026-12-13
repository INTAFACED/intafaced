import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { StaffDesk } from '@/components/staff-desk';
import { loadStaff } from '@/lib/staff-admin/staff-server';

export const dynamic = 'force-dynamic';

export default async function Page() {
  requireModulePage('identity-ops');
  const founder = await requireFounderPage();
  return <StaffDesk initial={await loadStaff(founder)} userId={founder.session.userId} />;
}
