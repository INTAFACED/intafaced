import { describe, expect, it } from 'vitest';
import { z, type ZodType } from 'zod';
import { signedAmountSchema, unsignedAmountSchema } from '../../../../packages/contracts/src/wire-amount.ts';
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
