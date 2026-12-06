/** How often the venue's record is read while a desk shows it. */
export const VENUE_POLL_MS = 2_000;
/**
 * How often a closed-trades journal is read while shown. The journal is worked on the box from the account's whole
 * history (fills, orders, funding), every read of which leaves from the box's one venue address: polled every 2 s, one
 * open journal spent more of that address than a trading desk. A trade closes into it within one read.
 */
export const JOURNAL_POLL_MS = 15_000;

/** A shared read with no good answer for too long, and no refusal to name: `ReadProblem` words it. */
export const READ_STALE = 'trade.venue.read_stale';

/**
 * A read the venue's rate limit holds for a few seconds: the venue is up and the read waits. A shared read keeps what it
 * shows and reads again on its next tick; `ReadProblem` words it as a read on its way, never as a venue that is down.
 */
export const READS_HELD = 'trade.venue.reads_held';
