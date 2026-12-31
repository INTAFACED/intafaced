/**
 * A type of zod can also write itself down as JSON Schema. The services publish theirs that way; nothing in a browser does, and it came along in the
 * first file of every page. So in a build no type brings its own writer, and `z.toJSONSchema(type)` finds the same ones in zod's list if it is ever used.
 */
const CLASSIC = /\/node_modules\/zod\/v4\/classic\/schemas\.js$/;
const WRITER = /^[ \t]*inst\._zod\.processJSONSchema = \(ctx, json, params\) => processors\.\w+\(inst, ctx, json, params\);\n/gm;
const METHODS = 'import { createStandardJSONSchemaMethod, createToJSONSchemaMethod } from "../core/to-json-schema.js";\n';
const REFUSES = `const createToJSONSchemaMethod = () => () => { throw new Error('In a browser a type does not write itself down: use z.toJSONSchema(type)'); };
const createStandardJSONSchemaMethod = createToJSONSchemaMethod;
`;

/** Null: this isn't that file. Zod written another way than this knows is an error, so that a new version never brings the writers back unseen. */
export function stripJsonSchemaSource(id, code) {
  if (!CLASSIC.test(id.split('?')[0].replace(/\\/g, '/'))) return null;
  const out = code.replace(WRITER, '').replace(METHODS, REFUSES);
  if (!out.includes(REFUSES) || /processJSONSchema|to-json-schema/.test(out))
    throw new Error(
      'strip-json-schema: zod writes its types down in another way now. Look at zod/v4/classic/schemas.js and change this file.',
    );
  return out;
}

export function stripJsonSchema() {
  return {
    name: 'intafaced-strip-json-schema',
    apply: 'build',
    transform: {
      filter: { id: CLASSIC },
      handler(code, id) {
        const next = stripJsonSchemaSource(id, code);
        return next === null ? null : { code: next, map: null };
      },
    },
  };
}
