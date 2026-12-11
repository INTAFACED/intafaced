import { notFound } from 'next/navigation';
import { requireModulePage } from '@/lib/module-page-guard';
import { isTicketId } from '@/lib/support/model';
import { readQueueQuery } from '@/lib/support/queue-query';
import { SupportDeskPage } from '../desk-page';

export default async function SupportTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ ticketId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  requireModulePage('support');
  const { ticketId } = await params;
  if (!isTicketId(ticketId)) notFound();
  return <SupportDeskPage query={readQueueQuery(await searchParams)} ticketId={ticketId.toLowerCase()} />;
}
