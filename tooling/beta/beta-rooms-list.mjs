/**
 * The pages that stand beside the app on the beta, each a service of its own under a name of its own. The front (beta-front.mjs) and what
 * starts them (beta-rooms.mjs) both read this list, so a room is added here and nowhere else.
 *
 * `settings` are the owner's words for the beta's TEST money (project-state#5680). Blank is off: the room says so by name. A line of the same
 * name in `~/.intafaced/beta/rooms/<name>.env` on the box wins, without a restart of anything else.
 * `reaches` is every place outside this machine a room's settings may name. With any other in them it isn't started. An address that stands
 * in a service's own code isn't seen here: `tooling/ci/boundary-scan.mjs` names the files that may hold one.
 * `off`, if a room has it, names settings that have to stay blank for now, and why. Then nothing can fill them, the box's own file neither.
 */
export const ROOMS = Object.freeze([
  {
    name: 'record',
    is: "The trader's record",
    host: 'record.intafaced.com',
    listen: 6231,
    port: 6230,
    service: 'svc-trader-record',
    schema: 'trader_record',
    connections: 4,
    heapMb: 512,
    door: 'TRADER_RECORD_FRONT_DOOR',
    // It reads the real exchange's public lists for whoever pastes an address (project-state decision PR #5741). It has no key, no order and
    // no money, and `checkRecorder` in tooling/ci/boundary-scan.mjs holds it to that.
    reaches: ['record.intafaced.com'],
    settings: {
      // Of the exchange's 1,200 points a minute for one internet address. The beta's own reader may ask 1,100 in a full one: 1,000 and
      // 100 for the wide book (`MOST_WEIGHT.first` and `BOOK_WEIGHT` in packages/market-reader/src/info.ts).
      TRADER_RECORD_WEIGHT_PER_MINUTE: '100',
      TRADER_RECORD_MAX_FOLLOWED: '10',
      TRADER_RECORD_KEEP_DAYS: '90',
      TRADER_RECORD_PUBLIC_URL: 'https://record.intafaced.com',
      // Both blank: there is no real app fee yet, so a record compares with none and says so.
      TRADER_RECORD_OUR_PERP_FEE_BPS: '',
      TRADER_RECORD_OUR_SPOT_FEE_BPS: '',
    },
    files: { TRADER_RECORD_SIGNING_KEY_FILE: 'testSigningKey' },
  },
]);
