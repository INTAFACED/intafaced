/**
 * What a trading group has on its page: the leader's markets, sessions, scans and a desk to copy, and how the leader trades. Who may see it is
 * svc-partner-desk's answer, asked for every read; the results are worked out by svc-trade from what the exchange lists.
 */
import { z } from 'zod';
import { marketSymbolSchema } from './market-symbol.js';
import { isScanCondition, SCAN_FLOORS, SCAN_METRICS, SCAN_SPANS, SCAN_WAYS, SCAN_WHICH } from './scan-rules.js';

const walletSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const codeSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** One line that reads as it was written: nothing in it is invisible or turns the text around. An emoji of several parts keeps its joints. */
const line = (most: number) =>
  z
    .string()
    .min(1)
    .max(most)
    .regex(
      /^[^\s\p{Cc}\p{Cf}\p{Cs}](?:(?:[^\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|\u200d)*[^\s\p{Cc}\p{Cf}\p{Cs}])?$/u,
      'one line, without invisible signs',
    );

export const GROUP_MARKETS_MAX = 40;
export const GROUP_SESSIONS_MAX = 20;
export const GROUP_SCANS_MAX = 12;

/** Only an address that a browser opens over a safe connection, with a real host and no name or password in it. */
export const groupLinkSchema = z
  .string()
  .max(300)
  .regex(/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{1,5})?(?:[/?#][^\s\p{Cc}\p{Cf}]*)?$/u, 'an https address');
export const groupSessionSchema = z.strictObject({
  id,
  title: line(80),
  /** Null: a lesson to open at any time. */
  at: instant.nullable(),
  link: groupLinkSchema,
});
export type GroupSession = z.infer<typeof groupSessionSchema>;

export const groupScanSchema = z.strictObject({
  id,
  name: line(40),
  /** What is asked, never what came of it. `list` and `held` are the reader's own. */
  set: z.strictObject({
    span: z.literal(SCAN_SPANS),
    sort: z.string().regex(/^[A-Za-z0-9]{1,24}$/),
    up: z.boolean(),
    which: z.enum(SCAN_WHICH),
    floor: z.literal(SCAN_FLOORS),
    when: z.array(z.strictObject({ of: z.enum(SCAN_METRICS), way: z.enum(SCAN_WAYS), than: z.number() })).max(SCAN_METRICS.length),
    chartLimit: z.literal(3).optional(),
  }),
});
export type GroupScan = z.infer<typeof groupScanSchema>;

/** Panels of one desk, and how deep they may lie in each other. */
export const GROUP_DESK_BOXES_MAX = 60;
const LEVELS = 10;
/** One shared desk, in characters of JSON. */
export const GROUP_DESK_SIZE_MAX = 60_000;
export const GROUP_DESK_WIDTHS = ['half', 'laptop', 'wide', 'ultra'] as const;
export type GroupDeskWidth = (typeof GROUP_DESK_WIDTHS)[number];

export type GroupDeskNode =
  { readonly g: string; readonly tabs: string[]; readonly on: string } | { dir: 'row' | 'col'; parts: GroupDeskNode[]; sizes: number[] };
const nodeAt = (deep: number): z.ZodType<GroupDeskNode> => {
  const group = z.strictObject({ g: id, tabs: z.array(id).min(1).max(GROUP_DESK_BOXES_MAX), on: id });
  if (deep === 0) return group;
  return z.union([
    group,
    z.strictObject({
      dir: z.enum(['row', 'col']),
      parts: z
        .array(z.lazy(() => nodeAt(deep - 1)))
        .min(1)
        .max(GROUP_DESK_BOXES_MAX),
      sizes: z.array(z.number().nonnegative().max(100_000)).min(1).max(GROUP_DESK_BOXES_MAX),
    }),
  ]);
};
/** The settings of a chart or a scanner: small, flat words and numbers. Every other panel is shared without its settings. */
const setting = z.union([z.string().max(200), z.number(), z.boolean(), z.null()]);
const settings = z.record(
  z.string().regex(/^[A-Za-z]{1,24}$/),
  z.union([
    setting,
    z
      .array(
        z.union([
          setting,
          z.record(z.string().max(24), z.union([setting, z.record(z.string().max(24), setting), z.array(setting).max(24)])),
        ]),
      )
      .max(40),
    z.record(z.string().max(24), setting),
  ]),
);
export const GROUP_DESK_KEEPS_SETTINGS = ['chart', 'scanner'] as const;
const boxSchema = z.strictObject({
  kind: z.string().regex(/^[a-z0-9-]{1,32}$/),
  link: z.number().int().min(0).max(6),
  /** Chosen by the leader. A market the desk only found for them never leaves it: it can show where they have a position. */
  market: marketSymbolSchema.nullable(),
  chosen: settings.optional(),
});
const deskAt = z.strictObject({ tree: nodeAt(LEVELS), boxes: z.record(id, boxSchema) });
/** A desk as its leader shared it: a copy, so what they change on theirs afterwards changes nothing here. */
export const groupDeskSchema = z.strictObject({
  name: line(40),
  at: z.strictObject({ half: deskAt.optional(), laptop: deskAt.optional(), wide: deskAt.optional(), ultra: deskAt.optional() }),
  /** The markets its panels of one colour change together. */
  links: z.strictObject({
    2: marketSymbolSchema.optional(),
    3: marketSymbolSchema.optional(),
    4: marketSymbolSchema.optional(),
    5: marketSymbolSchema.optional(),
    6: marketSymbolSchema.optional(),
  }),
});
export type GroupDesk = z.infer<typeof groupDeskSchema>;

const parts = {
  markets: z.array(marketSymbolSchema).max(GROUP_MARKETS_MAX),
  sessions: z.array(groupSessionSchema).max(GROUP_SESSIONS_MAX),
  scans: z.array(groupScanSchema).max(GROUP_SCANS_MAX),
  desk: groupDeskSchema.nullable(),
  /** Whether members see how the leader trades. Only the leader switches it. */
  results: z.boolean(),
};

export const groupPageSchema = z.strictObject({
  code: codeSchema,
  name: z.string().min(1).max(80),
  ledBy: z.string().min(1).max(80).nullable(),
  /** Whoever asked leads it. Then `members` says how many are in it, as of the last full hour; to a member it says nothing. */
  leads: z.boolean(),
  members: z.number().int().nonnegative().nullable(),
  /** Goes up with every change. 0: the leader has put nothing here yet. */
  version: z.number().int().nonnegative(),
  ...parts,
});
export type GroupPage = z.infer<typeof groupPageSchema>;
const changeSchema = z.strictObject(parts).partial();
export type GroupPageChange = z.infer<typeof changeSchema>;
const once = <T>(all: readonly T[]): boolean => new Set(all).size === all.length;
const panelsOf = (node: GroupDeskNode): string[] => ('tabs' in node ? [...node.tabs] : node.parts.flatMap(panelsOf));
/** Every panel stands in one place, one in front is there, and only a chart and a scanner bring settings along. */
function deskStands(desk: GroupDesk): boolean {
  const widths = Object.values(desk.at).filter((one) => one !== undefined);
  return (
    widths.length > 0 &&
    JSON.stringify(desk).length <= GROUP_DESK_SIZE_MAX &&
    widths.every(({ tree, boxes }) => {
      const names = panelsOf(tree);
      return (
        once(names) &&
        names.length <= GROUP_DESK_BOXES_MAX &&
        names.length === Object.keys(boxes).length &&
        names.every((name) => Object.hasOwn(boxes, name)) &&
        Object.values(boxes).every((box) => box.chosen === undefined || GROUP_DESK_KEEPS_SETTINGS.some((kind) => kind === box.kind))
      );
    })
  );
}
/** What one part of a change has to say of another: each market, session and scan once, conditions a scan can ask, and a desk that stands. */
const holdsTogether = ({ markets = [], sessions = [], scans = [], desk }: GroupPageChange): boolean =>
  once(markets) &&
  once(sessions.map((one) => one.id)) &&
  once(scans.map((one) => one.id)) &&
  scans.every(({ set }) => once(set.when.map((one) => one.of)) && set.when.every(isScanCondition)) &&
  (!desk || deskStands(desk));
/** Each part that is named is replaced whole, and every other stays. */
export const groupPageChangeSchema = changeSchema.refine(holdsTogether, 'the parts of this change hold together');

/** `GET /api/v1/groups/page`. Null: there is no such group for whoever asks, and it says no more than that. */
export const groupPageAnswerSchema = z.object({ page: groupPageSchema.nullable() });
/** `POST /api/v1/groups/page`, for its leader alone. */
export const groupPageWriteSchema = z.strictObject({
  owner: walletSchema,
  code: codeSchema,
  /** The one that was read. Another device may have changed it since. */
  version: z.number().int().nonnegative(),
  change: groupPageChangeSchema,
});
export const groupPageAskSchema = z.strictObject({ owner: walletSchema, code: codeSchema });

/** How far back the results go. Fixed, so that nobody picks the days that look best. */
export const GROUP_RESULTS_DAYS = 90;
/** The newest trades that are listed one by one. The sums count every one. */
export const GROUP_RESULTS_LISTED = 30;
export const groupResultsSchema = z.strictObject({
  /** The venue, as a person knows it. */
  venue: z.string().min(1).max(80),
  from: instant,
  asOf: instant,
  closed: z.number().int().nonnegative(),
  won: z.number().int().nonnegative(),
  lost: z.number().int().nonnegative(),
  /** Closed for exactly nothing. */
  even: z.number().int().nonnegative(),
  /** Closed, and what it came to can't be said: it is in no sum below. */
  unknown: z.number().int().nonnegative(),
  /** After fees and funding, in dollars. */
  net: decimal,
  gains: decimal,
  losses: decimal,
  best: decimal.nullable(),
  worst: decimal.nullable(),
  /** Trades that aren't counted: still open, or opened before `from`. `taken`: what they have already brought or cost in this time. Null: nobody can say. */
  rest: z.strictObject({
    open: z.number().int().nonnegative(),
    earlier: z.number().int().nonnegative(),
    taken: decimal.nullable(),
    /** What the open ones stand at now. */
    running: decimal.nullable(),
  }),
  /** Only days on which something closed, in UTC, oldest first. */
  days: z
    .array(
      z.strictObject({
        day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        closed: z.number().int().positive(),
        unknown: z.number().int().nonnegative(),
        net: decimal,
      }),
    )
    .max(GROUP_RESULTS_DAYS + 1),
  /** The newest ones, each as it ended. */
  trades: z
    .array(
      z.strictObject({
        market: z.string().min(1).max(80),
        side: z.enum(['long', 'short']),
        openedAt: instant,
        closedAt: instant,
        net: decimal.nullable(),
      }),
    )
    .max(GROUP_RESULTS_LISTED),
});
export type GroupResults = z.infer<typeof groupResultsSchema>;
/** `GET /api/v1/groups/results`. `shown`: the leader lets members see them. While they don't, a member gets null and the leader sees what would be shown. */
export const groupResultsAnswerSchema = z.object({ shown: z.boolean(), results: groupResultsSchema.nullable() });

export const ledGroupSchema = z.strictObject({ code: codeSchema, name: z.string().min(1).max(80) });
export type LedGroup = z.infer<typeof ledGroupSchema>;
/** `POST /api/v1/groups/led`: starts a group led by this wallet. Its name is its own, so the same words again never make a second one. */
export const groupStartSchema = z.strictObject({
  owner: walletSchema,
  name: z.string().min(1).max(60),
  ledBy: z.string().min(1).max(40).nullable(),
});
export const groupsLedSchema = z.object({ led: z.array(ledGroupSchema).max(50) });
