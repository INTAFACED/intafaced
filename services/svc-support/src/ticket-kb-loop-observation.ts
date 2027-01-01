export function ticketKbLoopObservedInLiveCompose(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TICKET_KB_LOOP_OBSERVED_IN_LIVE_COMPOSE?.trim() === 'true';
}

export type TicketKbLoopSnapshot = {
  lastTicketCreateAtMs: number;
};

export type TicketKbLoopObserver = {
  markTicketCreateSuccess(): void;
  snapshot(): TicketKbLoopSnapshot;
};

export function createTicketKbLoopObserver(): TicketKbLoopObserver {
  let lastTicketCreateAtMs = 0;
  return {
    markTicketCreateSuccess() {
      lastTicketCreateAtMs = Date.now();
    },
    snapshot() {
      return { lastTicketCreateAtMs };
    },
  };
}
