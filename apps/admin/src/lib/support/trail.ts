import type { SupportTicketEvent } from '@intafaced/contracts';

export function lastSequence(events: readonly SupportTicketEvent[]): number {
  return events.reduce((max, e) => (e.sequence > max ? e.sequence : max), 0);
}

export function newerByOthers(events: readonly SupportTicketEvent[], seen: number, me: string): SupportTicketEvent[] {
  return events
    .filter(
      (e) => e.sequence > seen && e.actorId.toLowerCase() !== me.toLowerCase() && e.kind !== 'grounding_read' && e.kind !== 'charts_lookup',
    )
    .sort((a, b) => a.sequence - b.sequence);
}

export function trailWords(e: SupportTicketEvent): string {
  const move = e.kind === 'status_changed' ? ` from ${e.fromStatus ?? '?'} to ${e.toStatus ?? '?'}` : '';
  return `#${e.sequence} ${e.kind}${move}${e.note ? ` (${e.note})` : ''}`;
}
