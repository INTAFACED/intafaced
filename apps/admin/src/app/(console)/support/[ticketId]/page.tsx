import { notFound } from 'next/navigation';
import { requireModulePage } from '@/lib/module-page-guard';
import { isTicketId } from '@/lib/support/model';
import { SupportDeskPage } from '../desk-page';

export default async function SupportTicketPage({ params }: { params: Promise<{ ticketId: string }> }) {
  requireModulePage('support');
  const { ticketId } = await params;
  if (!isTicketId(ticketId)) notFound();
  return <SupportDeskPage ticketId={ticketId.toLowerCase()} />;
}
