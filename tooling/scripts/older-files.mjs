// The files of earlier versions of a page. Whoever has it open across an update still finds every file it asks for next, and whoever comes back later
// is sent only what changed since the version their browser has (`static-encoding.mjs`).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DAY_MS = 86_400_000;
/** The first of the two that is reached ends it for the oldest version. */
export const KEPT = { ms: 7 * DAY_MS, bytes: 300 * 1024 * 1024 };
const PRINTS = 'prints.json';

/** As a browser names an older file it still has (RFC 9842). */
export const printOf = (body) => createHash('sha256').update(body).digest('base64');

/** `room-aaaaaaaa.js` in three: what every version of it is called, its hash, its kind. */
const PARTS = /^(.+-)([\w-]{8})(\.(?:js|css))$/;
/** Ends the name of a file that is kept as its difference from the one that took its place; the hash of that one follows. */
const FROM = '.from-';
const WORTH_IT = 4096;
const PACKED = { [zlib.constants.ZSTD_c_windowLog]: 23, [zlib.constants.ZSTD_c_checksumFlag]: 1 };

/** One folder for each update, named after its moment, with the files that ended then. */
const updatesIn = (home) => {
  try {
    return fs
      .readdirSync(home)
      .filter((name) => /^\d{13}$/.test(name))
      .sort();
  } catch {
    return [];
  }
};
const filesIn = (dir) =>
  fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((one) => one.isFile() && one.name !== PRINTS) : [];

/**
 * Before `next` takes the place of `dist`: what `dist` has and `next` doesn't goes to `home`, as its difference from the file that follows it
 * (most change only the names of others: a seventeenth of the bytes), else without a second copy on the same disk. What follows ends later, and
 * the oldest go first, so a difference never outlives what it is read with.
 */
export function keepOlderFiles(home, dist, next, { now = Date.now(), ms = KEPT.ms, bytes = KEPT.bytes } = {}) {
  const from = path.join(dist, 'assets');
  const ended = filesIn(from).filter(({ name }) => !name.endsWith('.br') && !fs.existsSync(path.join(next, 'assets', name)));
  fs.mkdirSync(home, { recursive: true });
  for (const name of fs.readdirSync(home)) if (name.endsWith('.part')) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  if (ended.length > 0) {
    const part = path.join(home, `${now}.part`);
    fs.mkdirSync(part);
    const prints = {};
    const follows = new Map();
    for (const { name } of filesIn(path.join(next, 'assets'))) {
      const [, stem, hash, kind] = PARTS.exec(name) ?? [];
      if (stem) follows.set(stem + kind, hash);
    }
    for (const { name } of ended) {
      const file = path.join(from, name);
      const [, stem, , kind] = PARTS.exec(name) ?? [];
      const body = /\.(?:js|css)$/.test(name) ? fs.readFileSync(file) : null;
      if (body) prints[printOf(body)] = name;
      const hash = body?.length >= WORTH_IT ? follows.get(stem + kind) : null;
      if (hash) {
        const packed = zlib.zstdCompressSync(body, {
          params: PACKED,
          dictionary: fs.readFileSync(path.join(next, 'assets', stem + hash + kind)),
        });
        if (packed.length < body.length / 2) {
          fs.writeFileSync(path.join(part, name + FROM + hash), packed);
          continue;
        }
      }
      try {
        fs.linkSync(file, path.join(part, name));
      } catch {
        fs.copyFileSync(file, path.join(part, name));
      }
    }
    fs.writeFileSync(path.join(part, PRINTS), JSON.stringify(prints));
    fs.renameSync(part, path.join(home, String(now)));
  }
  let sum = 0;
  let versions = 0;
  for (const update of updatesIn(home).reverse()) {
    const dir = path.join(home, update);
    for (const { name } of filesIn(dir)) sum += fs.statSync(path.join(dir, name)).size;
    if (now - Number(update) <= ms && sum <= bytes) versions += 1;
    else fs.rmSync(dir, { recursive: true, force: true });
  }
  return { ended: ended.length, versions };
}

/** What a server asks of them: a file by its name, and the content that a browser says it has. Read anew after each update. */
export function olderFiles(home) {
  let read = null;
  let names = new Map();
  let prints = new Map();
  const look = () => {
    const at = fs.statSync(home, { throwIfNoEntry: false })?.mtimeMs ?? null;
    if (at === read) return;
    names = new Map();
    prints = new Map();
    for (const update of updatesIn(home)) {
      const dir = path.join(home, update);
      try {
        for (const { name } of filesIn(dir)) names.set(name.split(FROM)[0], path.join(dir, name));
        for (const [print, name] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, PRINTS), 'utf8')))) prints.set(print, name);
      } catch {}
    }
    read = at;
  };
  const file = (name) => {
    look();
    return names.get(name) ?? null;
  };
  /** Its content, or null. `dist` is the build that is served now: the newest differences are read with its files. */
  const content = (name, dist) => {
    try {
      const steps = [];
      let at = file(name);
      while (at?.includes(FROM)) {
        steps.push(at);
        const [was, hash] = path.basename(at).split(FROM);
        const [, stem, , kind] = PARTS.exec(was);
        const now = path.join(dist, 'assets', stem + hash + kind);
        at = fs.existsSync(now) ? now : file(stem + hash + kind);
      }
      if (!at) return null;
      return steps.reduceRight((dictionary, step) => zlib.zstdDecompressSync(fs.readFileSync(step), { dictionary }), fs.readFileSync(at));
    } catch {
      return null;
    }
  };
  return {
    file,
    content,
    /** Null too when the file on the disk is no longer what its print says. */
    body(print, dist) {
      look();
      const body = prints.has(print) ? content(prints.get(print), dist) : null;
      return body && printOf(body) === print ? body : null;
    },
  };
}
