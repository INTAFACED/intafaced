import { core, figuresOf } from './core.mjs'; import { readFileSync, readdirSync } from 'node:fs'; import { join } from 'node:path';
const NEXT = process.env.REPO + '/apps/customer/src/next'; const { read, ELSE, SCREENS } = await core(NEXT + '/laws-source.test.ts');
const files = readdirSync(NEXT, { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f)).sort(); const t = new Map(files.map((f) => [f, readFileSync(join(NEXT, f), 'utf8')])); const figs = figuresOf(t.values(), ELSE);
const t0 = Date.now(); const all = [...t].filter(([f]) => SCREENS.test(f)).map(([f, c]) => [f, read(c, f, figs)]); console.log(all.length, 'files', Date.now() - t0, 'ms', figs.size, 'names');
let w = 0, p = 0, b = 0; for (const [, r] of all) for (const [k, v] of r.told) { w++; p += v.size; b += k.length + 4 + [...v.keys()].join(' | ').length; } console.log({ words: w, pairs: p, bytes: b, asks: all.reduce((a, [, r]) => a + r.asks, 0), says: all.reduce((a, [, r]) => a + r.says, 0) });
for (const k of ['mixed', 'cut', 'byHand', 'early']) { const x = all.flatMap(([, r]) => r[k]); console.log('\n## ' + k, x.length); console.log(x.slice(0, 45).join('\n')); }
