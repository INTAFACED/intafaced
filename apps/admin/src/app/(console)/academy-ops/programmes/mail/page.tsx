import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { MailDesk } from '@/components/academy-enrolment-desk';
import { loadMail } from '@/lib/academy/enrolment-server';

export default async function Page() {
  requireModulePage('academy-ops');
  const founder = await requireFounderPage();
  return <MailDesk initial={await loadMail(founder, null)} />;
}
