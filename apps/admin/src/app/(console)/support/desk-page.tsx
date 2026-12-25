import { requireFounderPage } from '@/lib/founder-page';
import { SupportDesk } from '@/components/support-desk';
import { loadQueue } from '@/lib/support/server';

export async function SupportDeskPage({ ticketId }: { ticketId?: string }) {
  const founder = await requireFounderPage();
  const initial = await loadQueue(founder);
  return <SupportDesk key={ticketId ?? ''} initial={initial} openTicketId={ticketId} />;
}
