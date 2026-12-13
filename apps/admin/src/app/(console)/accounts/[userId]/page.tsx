import { notFound } from 'next/navigation';
import { CustomerRecord } from '@/components/customer-record';
import { customerId, customerTab, requestIdQuery, tabPlan } from '@/lib/customer-record/record';
import { mayReadTab } from '@/lib/customer-record/tabs';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { loadReads } from '@/lib/ops-desk/server';

export default async function CustomerRecordPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  requireModulePage('accounts');
  const founder = await requireFounderPage();
  const userId = customerId((await params).userId);
  const query = await searchParams;
  const tab = customerTab(query.tab);
  const requestId = tab === 'developer' ? requestIdQuery(query.requestId) : undefined;
  if (userId === null || tab === null) notFound();
  const denied = !mayReadTab(founder.operator, tab);
  const plan = denied ? { reads: [], unwired: [] } : tabPlan(tab, userId, { requestId });
  const outcomes = await loadReads(founder, plan.reads);
  return (
    <CustomerRecord
      userId={userId}
      founderId={founder.session.userId}
      tab={tab}
      reads={plan.reads}
      outcomes={outcomes}
      unwired={plan.unwired}
      denied={denied}
      requestId={requestId}
    />
  );
}
