import { describe, expect, it } from 'vitest';
import { z, type ZodType } from 'zod';
import { signedAmountSchema, unsignedAmountSchema } from '../../../../packages/contracts/src/wire-amount.ts';
import { venueMarketStateSchema, venueUpcomingMaintenanceSchema } from '../../../../packages/contracts/src/trade-venue-door.ts';
import { readFast } from './read-fast.ts';

const fill = z.object({
  id: z.string().min(1).max(12),
  order: z.string().nullable(),
  side: z.enum(['buy', 'sell']),
  price: unsignedAmountSchema,
  fee: signedAmountSchema,
  result: signedAmountSchema.nullable(),
  at: z.string().datetime({ offset: true }),
  before: signedAmountSchema.optional(),
  count: z.number().int().positive().optional(),
  origin: z.enum(['user', 'stop']).nullish(),
});
const right = {
  id: 'f1',
  order: null,
  side: 'buy',
  price: '63211.5',
  fee: '-0.01',
  result: '1.5',
  at: '2026-12-24T10:00:00.000Z',
  before: '0',
  count: 3,
  origin: null,
};

/** Both say the same: right or wrong, what comes out, its fields in the same order, and why it was refused. */
function same(schema: ZodType, value: unknown): void {
  const zod = schema.safeParse(value),
    fast = readFast(schema, value);
  expect(fast.success).toBe(zod.success);
  if (zod.success && fast.success) {
    expect(fast.data).toStrictEqual(zod.data);
    expect(JSON.stringify(fast.data)).toBe(JSON.stringify(zod.data));
  } else expect(String((fast as { error?: unknown }).error)).toBe(String(zod.error));
}

describe('an answer read by the short way', () => {
  it('is what zod reads, for each field that is right, missing, empty or of another kind', () => {
    same(fill, right);
    same(z.array(fill), [right, { ...right, more: 1, id: 'f2' }]);
    const odd = [undefined, null, '', ' 1 ', '1', '-1', '1e3', '1.1234567890123456789', '100000000000000000000', 'buy', 0, 1, -1, 1.5, NaN, Infinity, true, [], {}, 'x'.repeat(13), '2026-12-24', '2026-12-24T10:00:00+08:00']; // prettier-ignore
    for (const key of Object.keys(right)) {
      const { [key as 'id']: _, ...less } = right;
      same(fill, less);
      for (const v of odd) same(fill, { ...right, [key]: v });
    }
    for (const v of odd) for (const s of [fill, z.array(fill), z.string(), z.number(), z.null(), z.unknown(), fill.nullable(), fill.optional()]) same(s, v); // prettier-ignore
  });

  it('leaves to zod what it does not know: other ways of a type, defaults, changes, strict objects and records', () => {
    const one = { is: 'a', n: '1' };
    for (const s of [
      z.object({ is: z.string().default('b'), n: z.coerce.number() }),
      z.object({ is: z.string().transform((v) => v.length), n: z.string().trim().toUpperCase() }),
      z.strictObject({ is: z.string() }),
      z.looseObject({ is: z.string() }),
      z.object({ is: z.string() }).catchall(z.string()),
      z.record(z.string(), z.string()),
      z.discriminatedUnion('is', [z.object({ is: z.literal('a'), n: z.string() }), z.object({ is: z.literal('b') })]),
      z.union([z.object({ is: z.literal('b') }), z.object({ n: z.string() })]),
      z.object({ is: z.string().catch('c'), n: z.string().prefault('2'), no: z.string().exactOptional() }),
      z.object({ is: z.string(), n: z.string().readonly() }).readonly(),
      z.lazy(() => z.object({ is: z.string() })),
      z.object({ is: z.string() }).and(z.object({ n: z.string() })),
      z.tuple([z.string(), z.string()]),
    ] as ZodType[])
      for (const v of [one, { is: ' b ', n: ' x ' }, { ...one, no: undefined }, { n: 'x' }, {}, null, ['a', 'b']]) same(s, v);
  });

  it('reads the ways of a type, lists by name and objects that take no other field as zod does', () => {
    const known = z.union([z.object({ known: z.literal(true), value: unsignedAmountSchema }), z.object({ known: z.literal(false) })]);
    for (const v of [
      { known: true, value: '1' },
      { known: true },
      { known: true, value: '-1' },
      { known: false, value: 'x' },
      {},
      null,
      1,
    ]) {
      same(known, v);
      same(z.record(z.string(), known), { BTC: v, ETH: { known: false } });
      same(z.strictObject({ a: known.optional(), rows: z.record(z.string(), z.array(z.number())) }), { a: v, rows: { x: [1, 2] } });
    }
    const list = z.record(z.string(), z.string().optional());
    for (const v of [{}, [], null, 'x', { a: '1', 2: '3' }, { b: undefined }, { a: 1 }, new Date(0), new Map(), { [Symbol('s')]: '1' }]) same(list, v); // prettier-ignore
    same(list, JSON.parse('{"b":"1","__proto__":"2","constructor":"3"}'));
    same(z.strictObject({ a: z.string() }), JSON.parse('{"a":"1","__proto__":"2"}'));
    same(z.strictObject({ a: z.string() }), { a: '1', b: undefined });
    // The first way that fits counts, also where a later one says more.
    same(z.union([z.object({ a: z.string() }), z.object({ a: z.string(), b: z.string() })]), { a: '1', b: '2' });
    same(z.union([list, z.string()]), new Map([['a', 1]]));
    same(z.xor([z.object({ a: z.string() }), z.object({ b: z.string() })]), { a: '1', b: '2' });
    for (const s of [z.record(z.enum(['a', 'b']), z.string()), z.partialRecord(z.enum(['a', 'b']), z.string()), z.looseRecord(z.string().regex(/^a/), z.string()), z.record(z.string().min(2), z.string())]) for (const v of [{ a: '1' }, { a: '1', b: '2' }, { ab: '1' }, { c: '3' }]) same(s, v); // prettier-ignore
  });

  it('asks each rule in its order, also one that reads the whole answer, and gives an own answer each time', () => {
    const asked: string[] = [],
      ruled = z
        .object({ a: z.string().refine((v) => (asked.push('a'), v !== 'no')), b: z.string() })
        .refine((v) => (asked.push('all'), v.a !== v.b), { path: ['b'] })
        .superRefine((v, ctx) => {
          asked.push('last');
          if (v.b === 'never') ctx.addIssue({ code: 'custom', message: 'never' });
        });
    const from = { a: 'x', b: 'y' },
      got = readFast(ruled, from);
    expect(got).toStrictEqual({ success: true, data: from });
    expect(asked).toEqual(['a', 'all', 'last']);
    expect(got.success && got.data).not.toBe(from);
    for (const v of [{ a: 'no', b: 'y' }, { a: 'x', b: 'x' }, { a: 'x', b: 'never' }, { a: 'x' }]) same(ruled, v);
  });

  it('takes no field from the prototype, and never lets one be set there', () => {
    const s = z.object({ a: z.string() });
    same(s, JSON.parse('{"a":"1","__proto__":{"b":1}}'));
    same(z.object({ toString: z.string().optional(), a: z.string() }), { a: '1' });
  });

  const isoTime = z.string().datetime({ offset: true }),
    maybe = <T extends ZodType>(value: T) => z.union([z.object({ known: z.literal(true), value }), z.object({ known: z.literal(false) })]);

  it('answers each rule on a word, a number or a list as zod does, at its edges too', () => {
    const texts = ['', 'a', 'ab', 'abc', 'abcd', 'abcde', '😀', '😀😀', 'a😀', '😀😀😀', '\ud83d', 'ABC', ' a ', '0x1', '2026-12-24', '2026-02-30', '2026-02-29T10:00:00Z', '2028-02-29T10:00:00Z', '2026-12-24T10:00:00Z', '2026-12-24T10:00:00+08:00', '2026-12-24T10:00:00', '2026-12-24T10:00:00.123Z\n', '10:00:00', 'P1D', 'https://a.b/\n', 'a@b.co', '::1', 'YWJj', 'YWJ', '123e4567-e89b-12d3-a456-426614174000']; // prettier-ignore
    for (const s of [
      z.string().min(0),
      z.string().min(1),
      z.string().min(2),
      z.string().min(3),
      z.string().max(0),
      z.string().max(1),
      z.string().max(2),
      z.string().min(2).max(3),
      z.string().length(2),
      z.string().nonempty(),
      z.string().regex(/^a/),
      z.string().regex(/a/g),
      z.string().regex(/a/y),
      z
        .string()
        .regex(/^[A-Z]+$/i)
        .min(2),
      z.string().trim().min(1).regex(/^a$/),
      z.string().regex(/^ a $/).trim().max(1),
      z.string().includes('b'),
      z.string().startsWith('a'),
      z.string().lowercase(),
      isoTime,
      z.string().datetime(),
      z.string().datetime({ local: true }),
      z.iso.date(),
      z.iso.time(),
      z.iso.duration(),
      z.string().date(),
      z.url(),
      z.string().url(),
      z.email(),
      z.uuid(),
      z.ipv6(),
      z.base64(),
      z.string().check(z.gt(1 as never)),
    ] as ZodType[])
      // prettier-ignore
      for (const v of [...texts, null, 1, ['a']]) for (let again = 0; again < 2; again++) same(s, v);
    const numbers = [
      0,
      -0,
      1,
      -1,
      2,
      5,
      5.5,
      0.1,
      1e21,
      NaN,
      Infinity,
      -Infinity,
      2 ** 31,
      2 ** 53,
      2 ** 53 - 1,
      -(2 ** 53),
      -(2 ** 53) + 1,
      '1',
      null,
      1n,
    ];
    for (const s of [
      z.number().int(),
      z.int(),
      z.int32(),
      z.uint32(),
      z.float32(),
      z.number().int().positive(),
      z.number().int().nonnegative(),
      z.number().negative(),
      z.number().nonpositive(),
      z.number().min(0).max(5),
      z.number().gt(0).lt(5),
      z.number().multipleOf(0.5),
      z.number().int().min(2).multipleOf(5),
      z.bigint().min(1n),
    ] as ZodType[])
      // prettier-ignore
      for (const v of numbers) same(s, v);
    for (const s of [
      z.array(z.string()).min(1),
      z.array(z.string()).min(2).max(3),
      z.array(z.string()).length(2),
      z.array(z.string()).nonempty(),
    ])
      for (const v of [[], ['a'], ['a', 'b'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd'], [1, 2], 'ab', { length: 2 }]) same(s, v);
    // A rule with a condition of its own.
    const late = z.string().refine((v) => v !== 'ab', { when: (p) => p.value !== 'ab' });
    for (const v of texts) same(late.min(1), v);
  });

  it('goes by the field that says which way an object is, and reads the same as trying them all', () => {
    const two = z.union([
        z.object({ on: z.literal(false) }),
        z.object({ on: z.literal(true), to: z.literal(false), why: z.string() }),
        z.object({ on: z.literal(true), to: z.literal(true) }),
      ]),
      loose = z.union([z.object({ is: z.literal('a').optional(), n: z.string() }), z.object({ is: z.literal('b') })]),
      mixed = z.union([z.object({ is: z.literal('a') }), z.string(), z.null()]),
      odd = z.union([z.object({ is: z.literal(['a', null, 0]) }), z.strictObject({ is: z.enum(['a', 'b']) })]),
      ruled = z.union([z.object({ is: z.literal('a'), n: z.string() }).refine((v) => v.n !== 'x'), z.object({ is: z.enum(['a', 'b']) })]),
      back = z.discriminatedUnion('is', [z.object({ is: z.literal('a') }), z.object({ is: z.literal('b') })], { unionFallback: true }),
      nested = z.discriminatedUnion('is', [z.discriminatedUnion('n', [z.object({ is: z.literal('a'), n: z.literal('x') }), z.object({ is: z.literal('b'), n: z.literal('y') })]), z.object({ is: z.literal('c') })]), // prettier-ignore
      proto = z.union([z.object({ toString: z.literal('a') }), z.object({ toString: z.literal('b'), n: z.string() })]);
    const all: unknown[] = [null, undefined, 1, 'a', [], ['a'], {}, { is: undefined }, { toString: 'b', n: 'x' }, JSON.parse('{"__proto__":{"is":"a"}}'), Object.create({ is: 'a', n: 'x', on: false })]; // prettier-ignore
    for (const on of [true, false, 'true', 1, null, 'toString', 'constructor', '__proto__'])
      for (const to of [true, false, undefined]) all.push({ on, to, why: 'x' }, { on, to }, { on });
    for (const is of ['a', 'b', 'c', null, 0, -0, NaN, '__proto__', 'constructor'])
      for (const n of ['x', 'y', 1, undefined]) all.push({ is, n }, { n, is, more: 1 }, { is });
    for (const s of [two, loose, mixed, odd, ruled, back, nested, proto, maybe(two).nullish()] as ZodType[]) for (const v of all) same(s, v); // prettier-ignore

    const row = { status: 'scheduled', noticeId: 'n', title: 't', startsAt: null, endsAt: 'x' };
    for (const v of [
      ...all,
      row,
      { ...row, status: 'in_progress' },
      { ...row, status: 'none' },
      { status: 'none' },
      { status: 'scheduled' },
      { status: 'gone' },
      { ...row, endsAt: undefined },
    ])
      // prettier-ignore
      same(venueUpcomingMaintenanceSchema, v);
  });

  it('reads a type that holds itself', () => {
    const tree = z.object({
      name: z.string(),
      get under() {
        return z.array(tree).optional();
      },
    });
    for (const v of [{ name: 'a' }, { name: 'a', under: [{ name: 'b', under: [] }] }, { name: 'a', under: [{ name: 1 }] }]) same(tree, v);
  });

  const market = {
    symbol: 'BTC', kind: 'perpetual', baseAsset: 'BTC', quoteAsset: 'USDC', tickSize: '1', priceSignificantFigures: 5, lotSize: '0.00001', status: 'trading',
    session: { known: true, value: { state: 'open', homeMarket: 'New York', offHoursMode: { known: false }, offHoursBand: { known: true, value: 'x' }, offHoursMaxLeverageBps: 1000, reopensAt: null, offHoursRule: { known: false } } },
    listing: { opensAt: '2026-12-24T10:00:00Z', delistsAt: null, routing: 'show', open: true, delisted: false },
    zone: null, feeTerms: { known: false }, upcomingMaintenance: { status: 'none' }, marginModes: ['cross', 'isolated'], funding1h: '-0.0001',
    funding: { rate: '0.0001', intervalSeconds: 3600, nextFundingAt: '2026-12-24T11:00:00.000Z' }, openInterest: '1.5',
  }; // prettier-ignore

  it('reads a market as zod does, whatever stands in any of its fields', () => {
    same(venueMarketStateSchema, market);
    const odd = [undefined, null, '', '1', '-1', 0, 1.5, -1, true, [], {}, { known: true }, { known: false }, { known: true, value: '1' }, { known: 'true' }, { status: 'x' }, '2026-12-24T10:00:00Z']; // prettier-ignore
    const change = (from: unknown, put: (v: unknown) => void): void => {
      if (typeof from !== 'object' || from === null) return;
      for (const [key, was] of Object.entries(from)) {
        const { [key as never]: _, ...less } = from as Record<string, unknown>;
        if (!Array.isArray(from)) put(less);
        for (const v of odd) put(Array.isArray(from) ? from.with(Number(key), v) : { ...from, [key]: v });
        change(was, (v) => put(Array.isArray(from) ? from.with(Number(key), v) : { ...from, [key]: v }));
      }
    };
    let tried = 0;
    change(market, (v) => (tried++, same(venueMarketStateSchema, v)));
    expect(tried).toBeGreaterThan(500);
  });

  it('asks zod nothing about times, whole numbers, patterns and ways that are right', () => {
    const at = z.string().datetime({ offset: true }),
      count = z.number().int().positive(),
      id = z
        .string()
        .min(1)
        .max(4)
        .regex(/^[a-z]+$/),
      way = z.discriminatedUnion('is', [z.object({ is: z.literal('a') }), z.object({ is: z.literal('b') })]),
      asked: string[] = [];
    for (const [name, one] of Object.entries({ at, count, id, way })) {
      const { _zod } = one as ZodType,
        run = _zod.run;
      _zod.run = (...given) => (asked.push(name), run(...given));
      for (const rule of [_zod as { check?: (p: never) => unknown }, ...(_zod.def.checks ?? []).map((c) => c._zod)]) {
        const check = rule.check;
        if (check) rule.check = (p: never) => (asked.push(`${name}'s rule`), check(p));
      }
    }
    const right = { at: '2026-12-24T10:00:00Z', count: 3, id: 'abc', way: { is: 'b' } };
    expect(readFast(z.object({ at, count, id, way }), right)).toStrictEqual({ success: true, data: right });
    expect(asked).toEqual([]);
  });

  it('is what zod reads for a thousand answers made by chance', () => {
    let seed = 7;
    const dice = (n: number): number => (seed = (seed * 48271) % 2147483647) % n,
      pick = <T>(of: readonly T[]): T => of[dice(of.length)]!,
      piece = (deep: number): unknown => {
        const kind = dice(deep ? 9 : 6);
        if (kind > 5) return kind === 6 ? Array.from({ length: dice(4) }, () => piece(deep - 1)) : Object.fromEntries(Object.keys(right).filter(() => dice(3)).map((k) => [k, piece(deep - 1)])); // prettier-ignore
        return pick([null, undefined, '1.5', '-2', 'buy', 'stop', '', 4, 0, false, '2026-12-24T10:00:00Z']);
      };
    for (let i = 0; i < 1000; i++) {
      const row: Record<string, unknown> = { ...right };
      for (let n = dice(3); n > 0; n--) row[pick(Object.keys(right))] = piece(1);
      same(z.object({ rows: z.array(fill), next: z.string().nullish() }), { rows: [right, row], next: pick(['x', null, undefined, 3]) });
      same(fill, piece(2));
    }
  });
});
