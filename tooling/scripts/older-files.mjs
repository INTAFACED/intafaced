// The files of earlier versions of a page. Whoever has it open across an update still finds every file it asks for next, and whoever comes back later
// is sent only what changed since the version their browser has (`static-encoding.mjs`).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DAY_MS = 86_400_000;
/** The first of the two that is reached ends it for the oldest version. An update ends about 9 MB and a busy day has a hundred: 300 MB were gone after
 * three and a half hours, and a page left open overnight could no longer close a trade. */
export const KEPT = { ms: 7 * DAY_MS, bytes: 3 * 1024 * 1024 * 1024 };
const PRINTS = 'prints.json';

/** As a browser names an older file it still has (RFC 9842). */
export const printOf = (body) => createHash('sha256').update(body).digest('base64');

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
const filesIn = (dir) => fs.readdirSync(dir, { withFileTypes: true }).filter((one) => one.isFile() && one.name !== PRINTS);

/** Before `next` takes the place of `dist`: what `dist` has and `next` doesn't goes to `home`, without a second copy on the same disk. */
export function keepOlderFiles(home, dist, next, { now = Date.now(), ms = KEPT.ms, bytes = KEPT.bytes } = {}) {
  const from = path.join(dist, 'assets');
  const ended = fs.existsSync(from)
    ? filesIn(from).filter(({ name }) => !name.endsWith('.br') && !fs.existsSync(path.join(next, 'assets', name)))
    : [];
  fs.mkdirSync(home, { recursive: true });
  for (const name of fs.readdirSync(home)) if (name.endsWith('.part')) fs.rmSync(path.join(home, name), { recursive: true, force: true });
  if (ended.length > 0) {
    const part = path.join(home, `${now}.part`);
    fs.mkdirSync(part);
    const prints = {};
    for (const { name } of ended) {
      const file = path.join(from, name);
      try {
        fs.linkSync(file, path.join(part, name));
      } catch {
        fs.copyFileSync(file, path.join(part, name));
      }
      if (/\.(?:js|css)$/.test(name)) prints[printOf(fs.readFileSync(file))] = name;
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
        for (const { name } of filesIn(dir)) names.set(name, path.join(dir, name));
        for (const [print, name] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, PRINTS), 'utf8'))))
          prints.set(print, path.join(dir, name));
      } catch {}
    }
    read = at;
  };
  return {
    file(name) {
      look();
      return names.get(name) ?? null;
    },
    /** Null too when the file on the disk is no longer what its print says. */
    body(print) {
      look();
      const file = prints.get(print);
      try {
        const body = file ? fs.readFileSync(file) : null;
        return body && printOf(body) === print ? body : null;
      } catch {
        return null;
      }
    },
  };
}
