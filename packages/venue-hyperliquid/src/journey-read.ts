import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * A journey's own read: a request to the venue server carrying `JOURNEY_READ_HEADER` runs inside `journeyRead`,
 * and every read the venue sends for it knows so (`isJourneyRead`). Live, such a read is sent to the venue even when an
 * answer is kept (`HyperliquidTestnetOptions.ownRead`) and recorded as the journey's (`HlRecordedCall.journey`); played
 * back, it is answered with the answer the journey's read got live (`replayRecording`), not the last one its epoch
 * recorded. A journey test marks a read it prices from (its `/best-prices`): the desk's own polls are never marked.
 * Node only: the browser's wallet reads never import it.
 */
export const journeyRead = new AsyncLocalStorage<true>();

/** The header that marks a request to the venue server as a journey's own read: `1`. */
export const JOURNEY_READ_HEADER = 'x-hl-journey-read';

/** Whether the read being sent now is a journey's own (`journeyRead`). */
export const isJourneyRead = (): boolean => journeyRead.getStore() === true;
