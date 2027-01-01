// Planted (never to be merged): hands the parser one file with a piece of another in it, as Node did in runs 52783759611 and 53054533869.
import { registerHooks } from 'node:module';
const which = process.env.GARBLE ?? '/wordlists/french.js';
registerHooks({
  load(url, context, next) {
    const got = next(url, context);
    return url.endsWith(which) ? { ...got, source: `${Buffer.from(got.source).toString()}\n\u202c牷;\n` } : got;
  },
});
