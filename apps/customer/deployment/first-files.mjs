#!/usr/bin/env node
/**
 * What a person downloads before a page of the app can stand: the page itself, the files that every page starts with, and what this page asks for beside
 * them (src/app/boot.ts writes that list into the build). It counts bytes, so it says the same on every machine.
 *
 *   node apps/customer/deployment/first-files.mjs                    what the build in dist weighs, against first-files.json
 *   node apps/customer/deployment/first-files.mjs --lower            writes what became lighter into first-files.json, and never a larger number
 *   node apps/customer/deployment/first-files.mjs --against <commit> builds your tree and that commit, and says what yours adds and where it comes from
 *   node apps/customer/deployment/first-files.mjs --daily            the same for main since the page was last slimmed (first-visit-daily.yml)
 *
 * Until the launch (`tooling/ci/phase.mjs`) a pull request is stopped only if it adds more than MOST itself, and what first-files.json says stops nobody.
 * From the launch that file holds again: no page heavier than it was, but for ROOM.
 */
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import vm from 'node:vm';
import zlib from 'node:zlib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DIST = path.join(HERE, '..', 'dist');
export const LIMITS = path.join(HERE, 'first-files.json');
/** Packers and small repairs move a page by a few hundred bytes. More than this is something new that everybody downloads first. */
export const ROOM = 0.01;
/** So many bytes may one pull request add over the line before it is stopped, until the launch. */
export const MOST = 5_000;
/** So much may main grow before the daily job asks for a slimmer page. */
export const DAILY = 15_000;
const APP = 'apps/customer';
const ROOT = path.join(HERE, '..', '..', '..');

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
export function firstFiles(dist = DIST, weights = new Map()) {
  const read = (name) => fs.readFileSync(path.join(dist, name));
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

/** What became heavier over the line on any page, the most first. */
export const grown = (now, was) =>
  Object.entries(now)
    .map(([page, is]) => ({ page, now: is.packed, by: is.packed - (was[page]?.packed ?? 0) }))
    .sort((a, b) => b.by - a.by);

/** Which source files weigh more on a page than they did, the most first. The packer has no answer for one file, so each byte of it weighs as its chunk's do. */
export const from = (now, was) =>
  Object.entries(now)
    .map(([file, { size, packed }]) => ({ file, by: Math.round((1 - (was[file]?.size ?? 0) / size) * packed) }))
    .filter(({ by }) => by > 0)
    .sort((a, b) => b.by - a.by);

/** Builds the app of the tree we stand in and weighs it: `{ pages, parts: { desk: { 'src/…': { size, packed } } } }`. A process of its own, for vite reads the folder. */
async function weighHere() {
  const { build } = await import(pathToFileURL(createRequire(path.resolve('package.json')).resolve('vite')).href);
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'first-files-dist-'));
  const sources = new Map();
  const note = {
    name: 'first-files-sources',
    generateBundle(_, bundle) {
      for (const one of Object.values(bundle))
        if (one.type === 'chunk')
          sources.set(
            `/${one.fileName}`,
            Object.entries(one.modules).map(([id, { renderedLength }]) => [id, renderedLength]),
          );
    },
  };
  try {
    await build({ logLevel: 'error', plugins: [note], build: { outDir, emptyOutDir: true } });
    const parts = {},
      weights = new Map(),
      pages = firstFiles(outDir, weights);
    for (const [page, names] of Object.entries(firstNames(outDir))) {
      parts[page] = {};
      for (const name of names) {
        const all = sources.get(name) ?? [],
          whole = all.reduce((sum, [, size]) => sum + size, 0);
        if (!whole) continue;
        const weight = weights.get(name).packed;
        for (const [id, size] of all) {
          const file = path
            .relative(path.resolve('../..'), id.split('?')[0])
            .replace(/^.*node_modules\/(?:\.pnpm\/)?/, 'npm: ')
            .replace(/^(npm: [^/]*)\/node_modules\/.*/, '$1');
          if (!size) continue;
          const one = (parts[page][file] ??= { size: 0, packed: 0 });
          one.size += size;
          one.packed += (weight * size) / whole;
        }
      }
    }
    return { pages, parts };
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}
const run = promisify(execFile);
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
async function weigh(tree) {
  const { stdout } = await run(process.execPath, [fileURLToPath(import.meta.url), '--weigh'], {
    cwd: path.join(tree, APP),
    maxBuffer: 1 << 28,
  });
  return JSON.parse(stdout.slice(stdout.lastIndexOf('\n{') + 1));
}
/** What the packages of a tree export, which its app is built from. */
const built = (tree) =>
  run(
    path.join(ROOT, 'node_modules', '.bin', 'turbo'),
    ['run', 'build', '--filter=@intafaced/customer^...', '--output-logs=errors-only', `--cache-dir=${path.join(ROOT, '.turbo', 'cache')}`],
    { cwd: tree, maxBuffer: 1 << 28 },
  );
/** Weighs another commit in a folder of its own, so nothing here moves. */
async function weighCommit(commit) {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'first-files-tree-'));
  try {
    git('worktree', 'add', '--quiet', '--detach', '--force', tree, commit);
    const same = ['pnpm-lock.yaml', 'pnpm-workspace.yaml'].every(
      (name) => fs.readFileSync(path.join(tree, name), 'utf8') === fs.readFileSync(path.join(ROOT, name), 'utf8'),
    );
    if (same) {
      // Each package has only links in there, and they lead to its neighbours in the same tree.
      fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(tree, 'node_modules'));
      for (const file of git('ls-files', '*/package.json').split('\n')) {
        const modules = path.join(path.dirname(file), 'node_modules');
        if (fs.existsSync(path.join(ROOT, modules)) && fs.existsSync(path.join(tree, file)))
          fs.cpSync(path.join(ROOT, modules), path.join(tree, modules), { recursive: true, verbatimSymlinks: true });
      }
    } else await run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], { cwd: tree, maxBuffer: 1 << 28 });
    await built(tree);
    return await weigh(tree);
  } finally {
    git('worktree', 'remove', '--force', tree);
  }
}
/**
 * The first of them that can be weighed. Main may not build, and then no repair of it could go in, because nothing stood there to compare with. What came in
 * since the last commit that builds is counted too. The change itself has to build in any case.
 */
export async function firstWeighed(commits, weighOne, say = console.log) {
  let why;
  for (const commit of commits)
    try {
      return await weighOne(commit);
    } catch (error) {
      why ??= error;
      say(`${commit.slice(0, 11)} can't be built, so the commit before it is weighed.`);
    }
  throw why;
}
/** That commit, and the ones before it that changed the app. Our machines on GitHub fetch only the newest two, so the others are fetched once they are asked for. */
function* before(commit) {
  const newest = git('rev-parse', commit);
  yield newest;
  if (git('rev-parse', '--is-shallow-repository') === 'true') git('fetch', '--quiet', '--no-tags', '--depth=100', 'origin', newest);
  for (const one of git('rev-list', '--first-parent', '--max-count=12', newest, '--', APP, 'packages').split('\n'))
    if (one && one !== newest) yield one;
}
async function compared(commit) {
  await built(ROOT); // first, so the other tree finds in the cache what both share
  const [now, was] = await Promise.all([weigh(ROOT), firstWeighed(before(commit), weighCommit)]);
  const pages = grown(now.pages, was.pages);
  const lines = pages.map(({ page, now: is, by }) => `${page.padEnd(6)} ${is} bytes, ${by < 0 ? '−' : '+'}${Math.abs(by)}`);
  return { most: pages[0], lines, sources: from(now.parts[pages[0].page], was.parts[pages[0].page] ?? {}).slice(0, 12) };
}
const written = (sources) => sources.map(({ file, by }) => `- \`${file}\`: about ${by} bytes more`).join('\n');
const LATER =
  "What isn't needed for the first picture is fetched later: later() in src/next/ui/columns/later.tsx, or import() where it is used.";

async function against(commit) {
  const { most, lines, sources } = await compared(commit);
  console.log(`What a first visit downloads, and what this change adds to it:\n${lines.join('\n')}`);
  if (most.by > 0 && sources.length) console.log(`On ${most.page}, where it comes from:\n${written(sources)}`);
  if (most.by <= MOST) return;
  console.log(
    `::error title=First download::This change adds ${most.by} bytes to ${most.page}; until the launch ${MOST} are free. ${LATER}`,
  );
  process.exitCode = 1;
}

/** One issue at a time. It counts from the day the last one was closed, or else from the day this job came. */
async function daily() {
  const title = 'The first visit downloads more than it did: fetch the biggest new pieces later';
  const gh = (...args) => execFileSync('gh', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  const last = JSON.parse(
    gh('issue', 'list', '--state', 'all', '--label', 'cloud', '--limit', '200', '--json', 'number,title,state,closedAt'),
  )
    .filter((issue) => issue.title === title)
    .sort((a, b) => b.number - a.number)[0];
  const since = last?.closedAt
    ? git('rev-list', '-1', '--first-parent', `--before=${last.closedAt}`, 'HEAD')
    : git('log', '--diff-filter=A', '--format=%H', '-1', '--', '.github/workflows/first-visit-daily.yml');
  const { most, lines, sources } = await compared(since);
  const sum = `What each page downloads first, and what came since ${since.slice(0, 10)}:\n\n\`\`\`\n${lines.join('\n')}\n\`\`\``;
  console.log(sum);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${sum}\n`);
  if (most.by <= DAILY) return;
  if (last?.state === 'OPEN') return console.log(`#${last.number} is open and asks for it already.`);
  const body = `Somebody who opens the app for the first time then waits a shorter time.\n\n${sum}\n\nWhat grew most on ${most.page}, each with its share of the packed file:\n\n${written(sources)}\n\n${LATER} Leave what the first picture shows, and what a price, an order or a balance needs.\n\n**Done when** \`node apps/customer/deployment/first-files.mjs --against ${since.slice(0, 10)}\` says less than +${DAILY / 3} for every page, and each page still shows the same first picture.`;
  console.log(gh('issue', 'create', '--title', title, '--label', 'cloud', '--body', body));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [way, commit] = process.argv.slice(2);
  if (way === '--weigh') console.log(`\n${JSON.stringify(await weighHere())}`);
  else if (way === '--against') await against(commit);
  else if (way === '--daily') await daily();
  else {
    const now = firstFiles();
    const limits = fs.existsSync(LIMITS) ? JSON.parse(fs.readFileSync(LIMITS, 'utf8')) : {};
    for (const [page, is] of Object.entries(now))
      console.log(
        `${page.padEnd(6)} ${String(is.packed).padStart(9)} packed (may have ${limits[page]?.packed})  ${String(is.scripts).padStart(9)} of script (may have ${limits[page]?.scripts})`,
      );
    if (way === '--lower') fs.writeFileSync(LIMITS, `${JSON.stringify(lowered(now, limits), null, 2)}\n`);
    for (const one of tooHeavy(now, limits)) console.log(one);
  }
}
