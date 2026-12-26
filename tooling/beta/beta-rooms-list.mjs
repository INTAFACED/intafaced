/**
 * The pages that stand beside the app on the beta, each a service of its own under a name of its own. The front (beta-front.mjs) and what
 * starts them (beta-rooms.mjs) both read this list, so a room is added here and nowhere else.
 *
 * `settings` are the owner's words for the beta's TEST money (project-state#5680). Blank is off: the room says so by name. A line of the same
 * name in `~/.intafaced/beta/rooms/<name>.env` on the box wins, without a restart of anything else.
 * `reaches` is every place outside this machine a room may name. With any other in its settings it isn't started.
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
    // The real exchange, whose public lists it reads. It has no key, no order and no money.
    reaches: ['record.intafaced.com'],
    settings: {
      // Of the exchange's 1,200 points a minute for one internet address. The beta's price reader takes 1,000 at most.
      TRADER_RECORD_WEIGHT_PER_MINUTE: '150',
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
