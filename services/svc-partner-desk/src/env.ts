import { z } from 'zod';
import { baseEnvSchema, httpEnvSchema, loadEnv, postgresEnvSchema, s2sEnvSchema, testNetworksAllowed } from '@intafaced/config';
import { frontDoor } from '@intafaced/feature-kit';
import { HL_TESTNET_API_URL, assertTestnetUrl } from '@intafaced/venue-hyperliquid';

const blankable = <T extends z.ZodType>(inner: T) =>
  z.preprocess((v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v), inner.optional());

export const STOP_POINTS = [
  'signed_stored',
  'sent_marked',
  'sent_not_stored',
  'fills_between_pages',
  'fills_inside_page',
  'statement_started',
  'statement_computed',
] as const;
export type StopPoint = (typeof STOP_POINTS)[number];

const schema = baseEnvSchema
  .merge(httpEnvSchema)
  .merge(postgresEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-partner-desk'),
      HTTP_PORT: z.coerce.number().int().min(1).max(65535).default(4030),
      /** Where people open the page. It is written into the sign-in message. */
      PUBLIC_ORIGIN: z.string().url().default('http://localhost:4030'),
      HL_API_URL: z.string().default(HL_TESTNET_API_URL),
      /**
       * The switch for the real servers. NO DEFAULT: blank is off, and APP_ENV=prod refuses. `on`: members join and trade in INTAFACED's app alone.
       * This service then sends nothing for anybody but the end of a fee, and its page is for leaders. It opens no network: see `venueUrlOf`.
       */
      PARTNER_DESK_PRODUCTION: blankable(z.enum(['on'])),
      /**
       * `on`: people practise here. The exchange is a program of ours on this machine, everybody gets money that isn't real, and a wallet made in
       * the page is enough. NO DEFAULT: blank is off. Only on the beta, and never together with a real network.
       */
      PARTNER_DESK_PRACTICE: blankable(z.enum(['on'])),
      /**
       * Where INTAFACED's app is, when members join and trade there: a leader's link opens it, and this page keeps the leader's side alone. It has to
       * trade on the exchange that this service reads. Blank: members join and trade on this page.
       */
      PARTNER_DESK_APP_URL: blankable(z.string().url()),

      /** With this, or a keyring in `S2S_KEYRING`, svc-trade can ask for an account's terms and tell of its orders. Blank: nobody can. */
      INTERNAL_SERVICE_SECRET: blankable(z.string().min(32)),

      /** INTAFACED's builder address. NO DEFAULT: blank refuses `owner.builder_unset`. */
      PARTNER_DESK_BUILDER_ADDRESS: blankable(z.string().regex(/^0x[0-9a-fA-F]{40}$/)),
      /** The app fee in tenths of a basis point (50 is 0.05%). The owner sets it. NO DEFAULT: blank refuses `owner.app_fee_unset`. */
      PARTNER_DESK_APP_FEE_TENTHS_BP: blankable(z.coerce.number().int().min(1).max(100)),
      /** The largest part of the app fee a leader may give out, in thousandths of a percent (60000 is 60%). Early leaders get it after their time. The owner sets it. NO DEFAULT: blank refuses `owner.leader_share_unset`. */
      PARTNER_DESK_LEADER_SHARE_MAX: blankable(z.coerce.number().int().min(1).max(100_000)),

      /**
       * Leaders with a part of their own instead of that one: `0xabc…=60000,0xdef…=70000`. Blank: nobody has one. It says what they may give out from
       * their next terms on; what members said yes to stays as it is.
       */
      PARTNER_DESK_LEADER_SHARES: z
        .string()
        .default('')
        .transform((v) =>
          v
            .split(/[\s,]+/)
            .filter(Boolean)
            .map((one) => one.toLowerCase().split('=')),
        )
        .refine(
          (list) =>
            list.every(
              ([who, share, more]) =>
                /^0x[0-9a-f]{40}$/.test(who ?? '') && /^[1-9]\d{0,5}$/.test(share ?? '') && Number(share) <= 100_000 && more === undefined,
            ),
          'must be wallet addresses, each with its part: 0x…=60000, with commas between them',
        )
        .transform((list) => list.map(([who = '', share]): [string, number] => [who, Number(share)]))
        .refine((list) => new Set(list.map(([who]) => who)).size === list.length, 'names one wallet twice')
        .transform((list): ReadonlyMap<string, number> => new Map(list)),

      /** The same for the early leaders. NO DEFAULT: blank refuses `owner.early_share_unset`. */
      PARTNER_DESK_EARLY_SHARE: blankable(z.coerce.number().int().min(1).max(100_000)),
      /** How many leaders can ever be early ones. NO DEFAULT: blank refuses `owner.early_most_unset`. */
      PARTNER_DESK_EARLY_MOST: blankable(z.coerce.number().int().min(0).max(1_000)),
      /** For how many days, counted from such a leader's first desk. NO DEFAULT: blank refuses `owner.early_days_unset`. */
      PARTNER_DESK_EARLY_DAYS: blankable(z.coerce.number().int().min(1).max(3_650)),
      /** The wallets of the early leaders, with commas between them. Blank: nobody is one. Taking a name off does not end a time that has begun. */
      PARTNER_DESK_EARLY_LEADERS: z
        .string()
        .default('')
        .transform((v) => [
          ...new Set(
            v
              .split(/[\s,]+/)
              .filter(Boolean)
              .map((a) => a.toLowerCase()),
          ),
        ])
        .refine((list) => list.every((a) => /^0x[0-9a-f]{40}$/.test(a)), 'must be wallet addresses with commas between them'),

      /** How long a prepared order can be signed and placed. */
      ORDER_TTL_MS: z.coerce.number().int().min(5_000).max(300_000).default(60_000),
      /** How long after that, on the venue's clock, an order the venue does not know is called not placed. */
      ORDER_GONE_MARGIN_MS: z.coerce.number().int().min(1_000).max(300_000).default(15_000),
      /** How long the trades of a reduce-only order must keep fitting the position before it counts as complete. */
      ORDER_LOOK_GAP_MS: z.coerce.number().int().min(200).max(600_000).default(30_000),
      /** An order that was sent and never seen counts as gone, for the money too, when a full search this long after its deadline still finds nothing. */
      ORDER_SURE_GONE_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(600_000),
      /** How long a member's approved maximum is used before it is read again. A refusal has it read at once. */
      APPROVAL_KEPT_MS: z.coerce.number().int().min(0).max(3_600_000).default(300_000),
      /** How long the balance and the mode of INTAFACED's fee account are used, for everybody together. */
      FEE_ACCOUNT_KEPT_MS: z.coerce.number().int().min(0).max(600_000).default(30_000),
      /** How often the trades of an account are read at the latest: after an order that the venue said has traded, and from its oldest open order on. */
      DEEP_READ_MS: z.coerce.number().int().min(100).max(86_400_000).default(300_000),
      /** How far a server of the venue may lag behind, or how long it may stand still, without us taking an old answer for the truth. */
      VENUE_LAG_MS: z.coerce.number().int().min(100).max(3_600_000).default(300_000),
      /** The first wait before a given-up or unexplained order is looked for again. The waits double, up to 6 hours. */
      LOOK_AGAIN_MS: z.coerce.number().int().min(100).max(3_600_000).default(60_000),
      /** The most orders one account may have prepared and not yet sent. */
      MAX_PREPARED_ORDERS: z.coerce.number().int().min(1).max(100).default(10),
      /**
       * How many points this service may use in a minute. External: Hyperliquid allows 1,200 per IP address, and others may ask from the same
       * one. The owner sets it, `SMALLEST_SHARE` or more, and beside the app `SMALLEST_SHARE_BESIDE_THE_APP`. NO DEFAULT: blank refuses `owner.request_share_unset`, and nothing is asked.
       */
      VENUE_WEIGHT_PER_MINUTE: blankable(z.coerce.number().int().min(1).max(1_000_000)),
      /** How often one page or one bot can make us ask the venue again. In between it gets what we have. */
      ORDER_READ_GAP_MS: z.coerce.number().int().min(0).max(60_000).default(10_000),
      STATEMENT_READ_GAP_MS: z.coerce.number().int().min(0).max(600_000).default(30_000),
      /** How often the fee total of one address is read while its desks trade. Ten times as often while it lacks money. */
      TOTAL_READ_EVERY_MS: z.coerce.number().int().min(0).max(3_600_000).default(600_000),
      /** How long after its end a day or month is closed, so that the venue has listed its last trades. */
      CLOSE_AFTER_MS: z.coerce.number().int().min(0).max(86_400_000).default(3_600_000),
      SYNC_EVERY_MS: z.coerce.number().int().min(100).max(600_000).default(5_000),
      /** The address of the front door, or a range. Only from there `x-forwarded-for` says who asks. Blank: the header counts for nothing. */
      PARTNER_DESK_FRONT_DOOR: z.string().default('').transform(frontDoor),
      /**
       * How often one caller may ask for a sign-in, sign in or open an invitation in a minute, together. Nobody is signed in there yet. A room or a
       * mobile network full of people is one caller, and a page with an invitation asks for it every half minute.
       */
      PARTNER_DESK_OPEN_CALLS_PER_MINUTE: z.coerce.number().int().min(1).max(100_000).default(300),
      SESSION_HOURS: z.coerce.number().int().min(1).max(72).default(12),
      /** A page of fills this long or longer may have more behind it. The venue's docs name both 500 and 2000. */
      HL_FILLS_PAGE: z.coerce.number().int().min(1).max(2_000).default(500),

      /** Tests only: the process stops for good at this point, so a test can kill it there. */
      PARTNER_DESK_STOP_AT: blankable(z.enum(STOP_POINTS)),
    }),
  );

export type PartnerDeskEnv = z.infer<typeof schema>;

/**
 * The smallest share of the venue's points with which an order that never arrived becomes "not placed" for certain, while others trade.
 * Measured with every real wait, 2,000 old orders and 2,000 trades, see README.md. With 500, new orders
 * were refused because of the look.
 */
export const SMALLEST_SHARE = 600;
/** The same where members trade in INTAFACED's app: what 500 held up were new orders of this page, and there are none. The app keeps 700 beside it. */
export const SMALLEST_SHARE_BESIDE_THE_APP = 500;
export function shareTooSmall(
  share: number,
  { PARTNER_DESK_APP_URL: app }: { PARTNER_DESK_APP_URL?: string | undefined } = {},
): string | null {
  const least = app === undefined ? SMALLEST_SHARE : SMALLEST_SHARE_BESIDE_THE_APP;
  return share < least
    ? `${share} points a minute are too few: it takes at least ${least} to be certain that an order never arrived, while others trade`
    : null;
}

/** An exchange of our own on this machine, or null. */
function ownVenue(url: string): string | null {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  return parsed?.protocol === 'http:' && parsed.hostname === '127.0.0.1' ? parsed.origin : null;
}
/** The venue is Hyperliquid's testnet. A test run and practice use a stand-in on this machine instead, and practice nothing else. */
export function venueUrlOf(url: string, appEnv: string, practice = false): string {
  const own = ownVenue(url);
  if (practice && own === null)
    throw new Error(
      'practice.with_a_real_network: PARTNER_DESK_PRACTICE runs only with an exchange of our own on this machine (HL_API_URL)',
    );
  if (own !== null && (practice || appEnv === 'test')) return own;
  return assertTestnetUrl(url);
}

export function readEnv(source: NodeJS.ProcessEnv = process.env): PartnerDeskEnv {
  const env = loadEnv(schema, source);
  const production = env.PARTNER_DESK_PRODUCTION === 'on';
  if (env.APP_ENV === 'prod' && !production)
    throw new Error('production.switched_off: svc-partner-desk starts with APP_ENV=prod only where PARTNER_DESK_PRODUCTION is on');
  if (production && !env.PARTNER_DESK_APP_URL?.startsWith('https://'))
    throw new Error(
      'production.without_the_app: PARTNER_DESK_PRODUCTION needs PARTNER_DESK_APP_URL, the https address where members join and trade',
    );
  if (env.PARTNER_DESK_STOP_AT !== undefined && env.APP_ENV !== 'test') throw new Error('PARTNER_DESK_STOP_AT is for APP_ENV=test only');
  const practice = env.PARTNER_DESK_PRACTICE === 'on';
  if (practice && !testNetworksAllowed(source))
    throw new Error('practice.outside_the_beta: PARTNER_DESK_PRACTICE runs on the beta, in dev and in tests, and nowhere else');
  if (practice && production)
    throw new Error('practice.in_production: PARTNER_DESK_PRACTICE and PARTNER_DESK_PRODUCTION exclude each other');
  const small = env.VENUE_WEIGHT_PER_MINUTE === undefined ? null : shareTooSmall(env.VENUE_WEIGHT_PER_MINUTE, env);
  // The tests measure smaller ones too. Readiness says it there.
  if (small !== null && env.APP_ENV !== 'test') throw new Error(`VENUE_WEIGHT_PER_MINUTE: ${small}`);
  const {
    PARTNER_DESK_EARLY_LEADERS: named,
    PARTNER_DESK_EARLY_MOST: most,
    PARTNER_DESK_EARLY_SHARE: early,
    PARTNER_DESK_LEADER_SHARE_MAX: later,
  } = env;
  if (most !== undefined && named.length > most)
    throw new Error(`PARTNER_DESK_EARLY_LEADERS names ${named.length} wallets, and PARTNER_DESK_EARLY_MOST allows ${most}`);
  if (early !== undefined && later !== undefined && early < later)
    throw new Error('PARTNER_DESK_EARLY_SHARE is below PARTNER_DESK_LEADER_SHARE_MAX: early leaders would get less than everybody else');
  return { ...env, HL_API_URL: venueUrlOf(env.HL_API_URL, env.APP_ENV, practice) };
}
