import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';
import * as zod from 'zod';
import { stripJsonSchema, stripJsonSchemaSource } from './strip-json-schema.mjs';

/** No such file: what stands in it is given below. */
const ENTRY = fileURLToPath(new URL('./in-a-build.js', import.meta.url));
/** A piece of the app as a build makes it, with zod in it. */
async function built(code, plugins) {
  const made = await build({
    configFile: false,
    logLevel: 'error',
    plugins: [
      { name: 'entry', resolveId: (id) => (id === ENTRY ? id : undefined), load: (id) => (id === ENTRY ? code : undefined) },
      ...plugins,
    ],
    build: { write: false, minify: false, lib: { entry: ENTRY, formats: ['iife'], name: 'made' } },
  });
  const text = [made].flat()[0].output[0].code;
  return { text, made: new Function(`${text}\nreturn made;`)() };
}
const RECORD = `z.object({
  id: z.string().min(1).max(9), kind: z.enum(['a', 'b']), n: z.number().int().nonnegative(), at: z.string().datetime(),
  list: z.array(z.union([z.literal('x'), z.null()])), more: z.record(z.string(), z.boolean()).optional(), text: z.string().trim().default('-'),
}).strict()`;
const RIGHT = { id: 'one', kind: 'a', n: 2, at: '2026-12-31T00:00:00Z', list: ['x', null], more: { a: true }, text: ' t ' };
const GIVEN = [
  RIGHT,
  { ...RIGHT, text: undefined },
  { ...RIGHT, id: '' },
  { ...RIGHT, n: 1.5 },
  { ...RIGHT, at: 'now' },
  { ...RIGHT, extra: 1 },
  null,
];

describe('zod in a build of the app', () => {
  it('reads every answer as before, and brings nothing along that writes a type down', async () => {
    const code = `import { z } from 'zod'; export const type = ${RECORD}; export const { minLength, maxLength } = type.shape.id;`;
    const [now, was] = await Promise.all([built(code, [stripJsonSchema()]), built(code, [])]);
    const say = ({ made }) => GIVEN.map((one) => JSON.stringify(made.type.safeParse(one)));
    expect(say(now)).toEqual(say(was));
    expect(say(now).filter((one) => one.includes('"success":true'))).toHaveLength(2);
    expect([now.made.minLength, now.made.maxLength]).toEqual([1, 9]);
    expect(was.text).toContain('Non-representable type');
    expect(now.text).not.toContain('Non-representable type');
    expect(now.text).not.toContain('objectProcessor');
    expect(() => now.made.type.toJSONSchema()).toThrow('use z.toJSONSchema(type)');
  }, 60_000);

  it('still writes a type down for whoever asks zod itself', async () => {
    const { made } = await built(`import { z } from 'zod'; export const said = z.toJSONSchema(${RECORD});`, [stripJsonSchema()]);
    const type = new Function('z', `return ${RECORD}`)(zod.z);
    expect(made.said).toEqual(JSON.parse(JSON.stringify(zod.z.toJSONSchema(type))));
  }, 60_000);

  it('refuses a zod that is written another way, and leaves every other file alone', () => {
    const file = '/x/node_modules/zod/v4/classic/schemas.js';
    expect(() => stripJsonSchemaSource(file, 'inst._zod.processJSONSchema = other;')).toThrow(
      'zod writes its types down in another way now',
    );
    expect(stripJsonSchemaSource('/x/node_modules/zod/v4/core/schemas.js', 'x')).toBeNull();
  });
});
