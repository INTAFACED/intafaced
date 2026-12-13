import Link from 'next/link';
import { requireFounderPage } from '@/lib/founder-page';
import { SupportDesk } from '@/components/support-desk';
import { KbPanel } from '@/components/support-kb-panel';
import { GroupsPanel } from '@/components/support-groups-panel';
import { StaffPanel } from '@/components/support-staff-panel';
import { RoutingWaiting } from '@/components/support-routing-waiting';
import { loadGroups, loadKb, loadQueue, loadRoutingWaiting, loadStaff } from '@/lib/support/server';
import { queueQueryString, type QueueQuery } from '@/lib/support/queue-query';

export async function SupportDeskPage({ query, ticketId }: { query: QueueQuery; ticketId?: string }) {
  const founder = await requireFounderPage();
  const [initial, kb, staff, groups, waiting] = await Promise.all([
    loadQueue(founder, query),
    loadKb(founder),
    loadStaff(founder),
    loadGroups(founder),
    loadRoutingWaiting(founder),
  ]);
  return (
    <SupportDesk
      key={`${queueQueryString(query)}:${ticketId ?? ''}`}
      initial={initial}
      userId={founder.session.userId}
      openTicketId={ticketId}
    >
      <p>
        <Link href="/support/settings">Help centre settings and contact details</Link> ·{' '}
        <Link href="/support/articles">Write and review help articles</Link>
      </p>
      <RoutingWaiting initial={waiting} />
      <StaffPanel initial={staff} />
      <GroupsPanel initial={groups} />
      <KbPanel initial={kb} />
    </SupportDesk>
  );
}
