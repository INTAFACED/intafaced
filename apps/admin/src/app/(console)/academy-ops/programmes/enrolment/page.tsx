import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { EnrolmentDesk } from '@/components/academy-enrolment-desk';
import { loadEnrolment } from '@/lib/academy/enrolment-server';

export default async function Page() {
  requireModulePage('academy-ops');
  const founder = await requireFounderPage();
  return <EnrolmentDesk initial={await loadEnrolment(founder)} />;
}
