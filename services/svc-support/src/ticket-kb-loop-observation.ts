export function ticketKbLoopObservedInLiveCompose(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TICKET_KB_LOOP_OBSERVED_IN_LIVE_COMPOSE?.trim() === 'true';
}

export const TICKET_KB_LOOP_OBSERVED_IN_LIVE_COMPOSE = ticketKbLoopObservedInLiveCompose();

export type TicketKbLoopSnapshot = {
  lastTicketCreateAtMs: number;
  lastKbSearchAtMs: number;
  lastKbGetAtMs: number;
};

export type TicketKbLoopObserver = {
  markTicketCreateSuccess(): void;
  markKbSearchSuccess(): void;
  markKbGetSuccess(): void;
  snapshot(): TicketKbLoopSnapshot;
};

export function createTicketKbLoopObserver(): TicketKbLoopObserver {
  let lastTicketCreateAtMs = 0;
  let lastKbSearchAtMs = 0;
  let lastKbGetAtMs = 0;
  return {
    markTicketCreateSuccess() {
      lastTicketCreateAtMs = Date.now();
    },
    markKbSearchSuccess() {
      lastKbSearchAtMs = Date.now();
    },
    markKbGetSuccess() {
      lastKbGetAtMs = Date.now();
    },
    snapshot() {
      return { lastTicketCreateAtMs, lastKbSearchAtMs, lastKbGetAtMs };
    },
  };
}
