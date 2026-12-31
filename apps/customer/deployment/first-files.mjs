#!/usr/bin/env node
/**
 * What a person downloads before a page of the app can stand: the page itself, the files that every page starts with, and what this page asks for beside
 * them (src/app/boot.ts writes that list into the build). It counts bytes, so it says the same on every machine.
 *
 *   node apps/customer/deployment/first-files.mjs            what the build in dist weighs, against first-files.json
 *   node apps/customer/deployment/first-files.mjs --lower    writes what became lighter into first-files.json, and never a larger number
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import zlib from 'node:zlib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DIST = path.join(HERE, '..', 'dist');
export const LIMITS = path.join(HERE, 'first-files.json');
/** Packers and small repairs move a page by a few hundred bytes. More than this is something new that everybody downloads first. */
export const ROOM = 0.01;

/** Up to quality 9 the packer jumps: 60 letters more in the start file weigh 4,000 bytes one time and none the next. At 10 the same letters weigh the same. */
const packed = (bytes) => {
  const { BROTLI_PARAM_QUALITY, BROTLI_PARAM_SIZE_HINT } = zlib.constants;
  return zlib.brotliCompressSync(bytes, { params: { [BROTLI_PARAM_QUALITY]: 10, [BROTLI_PARAM_SIZE_HINT]: bytes.length } }).length;
};
const own = (html, what) =>
  [...html.matchAll(what)].map((found) => found[1]).filter((name) => name.startsWith('/') || name.startsWith('./'));

/** `{ desk: ['index.html', '/assets/…'], … }`: what each page asks for before it stands. */
export function firstNames(dist = DIST) {
  const read = (name) => fs.readFileSync(path.join(dist, name));
  const html = read('index.html').toString();
  const every = new Set([...own(html, /<script[^>]*\ssrc="([^"]+)"/g), ...own(html, /<link[^>]*\shref="([^"]+\.(?:js|css))"/g)]);
  const boot = [...every].find((name) => /\/boot-[0-9a-f]+\.js$/.test(name));
  if (!boot) throw new Error('first-files: index.html names no boot file, so nobody knows what a page asks for');
  // The packer writes the list in its own way, desk:[`/assets/…`] or home:`/assets/…,/assets/…`.split(`,`), so it is read as the script that it is.
  const list = [
    ...read(boot)
      .toString()
      .matchAll(/\{\s*["'`]?(?:desk|home|phone|door)["'`]?\s*:[^{}]*\}/g),
  ]
    .flatMap(([found]) => Object.entries(vm.runInNewContext(`(${found})`, {}, { timeout: 1000 })))
    .filter(([page, files]) => /^(?:desk|home|phone|door)$/.test(page) && files?.length > 0 && files.every?.((one) => one.startsWith('/')));
  if (list.length !== 4) throw new Error(`first-files: the boot file names the files of ${list.length} pages and not of four`);
  return Object.fromEntries(list.map(([page, more]) => [page, ['index.html', ...new Set([...every, ...more])]]));
}

/** `{ desk: { packed, scripts }, … }`: bytes over the line, and bytes of script that the browser has to read. */
export function firstFiles(dist = DIST) {
  const read = (name) => fs.readFileSync(path.join(dist, name));
  const weights = new Map();
  const weigh = (name) => {
    if (!weights.has(name)) {
      const bytes = read(name);
      weights.set(name, {
        packed: /\.(js|css|html)$/.test(name) ? packed(bytes) : bytes.length,
        scripts: name.endsWith('.js') ? bytes.length : 0,
      });
    }
    return weights.get(name);
  };
  return Object.fromEntries(
    Object.entries(firstNames(dist)).map(([page, names]) => {
      const all = names.map(weigh);
      return [page, { packed: all.reduce((sum, one) => sum + one.packed, 0), scripts: all.reduce((sum, one) => sum + one.scripts, 0) }];
    }),
  );
}

/** What is heavier than it may be, one sentence for each. */
export function tooHeavy(now, limits) {
  const found = [];
  for (const [page, is] of Object.entries(now))
    for (const [what, words] of [
      ['packed', 'over the line'],
      ['scripts', 'of script to read'],
    ]) {
      const most = limits[page]?.[what];
      if (most === undefined) found.push(`${page}: no limit stands in first-files.json`);
      else if (is[what] > most * (1 + ROOM))
        found.push(`${page}: ${is[what]} bytes ${words} before it stands, ${is[what] - most} more than the ${most} it may have`);
    }
  return found;
}

/** The limits with every number that went down. A larger one stays out: whoever adds something to a page's first files takes something else out. */
export const lowered = (now, limits) =>
  Object.fromEntries(
    Object.entries(now).map(([page, is]) => [
      page,
      Object.fromEntries(Object.entries(is).map(([what, bytes]) => [what, Math.min(bytes, limits[page]?.[what] ?? Infinity)])),
    ]),
  );

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const now = firstFiles();
  const limits = fs.existsSync(LIMITS) ? JSON.parse(fs.readFileSync(LIMITS, 'utf8')) : {};
  for (const [page, is] of Object.entries(now))
    console.log(
      `${page.padEnd(6)} ${String(is.packed).padStart(9)} packed (may have ${limits[page]?.packed})  ${String(is.scripts).padStart(9)} of script (may have ${limits[page]?.scripts})`,
    );
  if (process.argv.includes('--lower')) fs.writeFileSync(LIMITS, `${JSON.stringify(lowered(now, limits), null, 2)}\n`);
  for (const one of tooHeavy(now, limits)) console.log(one);
}
