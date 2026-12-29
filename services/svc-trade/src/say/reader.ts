import type { Sql } from 'postgres';
import { z } from 'zod';
import { saidSchema, sayMeaningsSchema, sayReadsSchema, type SayFacts, type SayReads } from '@intafaced/contracts/trade-say-procedures';
import { accountOf, marketsOf, MEANINGS, PAGE } from './page.js';

export type SayErrorCode = 'trade.say_unset' | 'trade.say_unavailable' | 'trade.say_day_limit';
export class SayError extends Error {
  constructor(
    message: string,
    readonly code: SayErrorCode,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** What goes to the model. Nothing in it says whose sentence it is. */
export interface SayAsk {
  readonly page: string;
  readonly said: string;
  /** The only shape its answer may have. */
  readonly shape: z.ZodType;
}
/** The model, or what stands in for it in a test. */
export type SayModel = (ask: SayAsk) => Promise<unknown>;

export interface SayUses {
  /** Counts one more for this person today. False: they had them all, and nothing was counted. */
  take(userId: string, most: number, now: Date): Promise<boolean>;
}

const UsedRow = z.object({ sentences: z.number().int() });
export const sqlSayUses = (sql: Sql): SayUses => ({
  async take(userId, most, now) {
    const day = now.toISOString().slice(0, 10),
      // One statement, so that two sentences at the same moment never both take the last one.
      rows = await sql`
      INSERT INTO trade.say_uses (user_id, day, sentences) VALUES (${userId}, ${day}, 1)
      ON CONFLICT (user_id) DO UPDATE SET
        day = EXCLUDED.day,
        sentences = CASE WHEN trade.say_uses.day = EXCLUDED.day THEN trade.say_uses.sentences + 1 ELSE 1 END
      WHERE trade.say_uses.day <> EXCLUDED.day OR trade.say_uses.sentences < ${most}
      RETURNING sentences`;
    return UsedRow.array().parse(rows).length > 0;
  },
});

/** Whose model it is stands in the settings alone. */
export interface SaySettings {
  readonly key: string;
  readonly perDay: string;
  /** Where a sentence goes: the full address, https only. */
  readonly url: string;
  readonly model: string;
  /** One line that has to go along, such as the version of the provider's interface: "name: value". */
  readonly header: string;
  readonly timeoutMs: number;
}

const HEADER = /^([a-z][a-z0-9-]*):\s*(\S+)$/i;
/** The shape in the words that the provider can enforce. Other limits stand in it as text, and are held to when the answer comes. */
const KEPT = new Set(['type', 'enum', 'items', 'properties', 'required', 'additionalProperties']);
function shapeOf(schema: unknown): unknown {
  if (Array.isArray(schema) || typeof schema !== 'object' || schema === null) return schema;
  const all = Object.entries(schema).filter(([k]) => k !== '$schema'),
    limits = all.filter(([k]) => !KEPT.has(k)).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return {
    ...Object.fromEntries(
      all
        .filter(([k]) => KEPT.has(k))
        .map(([k, v]) =>
          k === 'properties' ? [k, Object.fromEntries(Object.entries(v).map(([name, one]) => [name, shapeOf(one)]))] : [k, shapeOf(v)],
        ),
    ),
    ...(limits.length ? { description: `{${limits.join(', ')}}` } : {}),
  };
}

const replySchema = z.object({
  stop_reason: z.string().nullable(),
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

export function sayModel({ key, url, model, header, timeoutMs }: Omit<SaySettings, 'perDay'>): SayModel {
  const [, name, value] = HEADER.exec(header.trim()) ?? [];
  // One try: whoever typed it is waiting, and without an answer the app reads the sentence itself.
  return async ({ page, said, shape }) => {
    const res = await fetch(url, {
      method: 'POST',
      // The key goes to the address in the settings and nowhere else.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...(name && value ? { [name]: value } : {}) },
      body: JSON.stringify({
        model,
        max_tokens: 3000,
        system: [{ type: 'text', text: page, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: said }],
        output_config: { effort: 'low', format: { type: 'json_schema', schema: shapeOf(z.toJSONSchema(shape)) } },
      }),
    });
    if (!res.ok) throw new Error(`the model answered ${res.status}`);
    const reply = replySchema.parse(await res.json());
    if (reply.stop_reason !== 'end_turn') throw new Error(`the model stopped with ${reply.stop_reason}`);
    return shape.parse(JSON.parse(reply.content.map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join('')));
  };
}

/** Reads one sentence, twice at the same time. It decides nothing: the app works out what was meant, and the person confirms it. */
export class SayReader {
  constructor(
    private readonly deps: { readonly model: SayModel; readonly perDay: number; readonly uses: SayUses; readonly now: () => Date },
  ) {}

  async read(userId: string, text: string, facts: SayFacts): Promise<SayReads> {
    const { model, perDay, uses, now } = this.deps;
    // Counted before it is asked: a sentence that fails costs as much as one that works.
    if (!(await uses.take(userId, perDay, now())))
      throw new SayError('That was the last sentence for today that can be read this way. Short orders still work.', 'trade.say_day_limit');
    try {
      const said = `${accountOf(facts)}\n\nTHEY SAY:\n${text}`,
        read: SayAsk = { page: `${PAGE}\n\n${marketsOf(facts)}`, said, shape: saidSchema },
        // One of them alone is no answer: nobody would know what the others saw in it.
        [one, other, more] = await Promise.all([model(read), model(read), model({ page: MEANINGS, said, shape: sayMeaningsSchema })]);
      return sayReadsSchema.parse({ reads: [one, other], ...sayMeaningsSchema.parse(more) });
    } catch (err) {
      throw new SayError('The sentence could not be read right now', 'trade.say_unavailable', { cause: err });
    }
  }
}

/** Null while the owner hasn't set all of it: whose model it is, its key, and the number of sentences for a person and a day. */
export function sayReader(settings: SaySettings, uses: SayUses): SayReader | null {
  const key = settings.key.trim(),
    perDay = settings.perDay.trim(),
    url = settings.url.trim(),
    model = settings.model.trim();
  if (!key || !model || !/^[1-9]\d{0,4}$/.test(perDay) || !/^https:\/\/[^\s@]+$/.test(url)) return null;
  return new SayReader({ model: sayModel({ ...settings, key, url, model }), perDay: Number(perDay), uses, now: () => new Date() });
}
