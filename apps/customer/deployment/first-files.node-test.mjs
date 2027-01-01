// What a person downloads before a page can stand. It runs after the build, on the files that would be deployed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { building } from '../../../tooling/ci/phase.mjs';
import { firstFiles, firstWeighed, from, grown, LIMITS, lowered, ROOM, tooHeavy } from './first-files.mjs';

const limits = JSON.parse(fs.readFileSync(LIMITS, 'utf8'));

// Until the launch only what one pull request adds is judged, against main (`first-files.mjs --against`, in ci.yml).
test('no page of the app is heavier than it was', (t) => {
  const heavy = tooHeavy(firstFiles(), limits);
  if (building) return heavy.forEach((one) => t.diagnostic(one));
  assert.equal(
    heavy.length,
    0,
    `${heavy.join('\n')}\nWhat isn't needed for the first picture is fetched later: later() in src/next/ui/columns/later.tsx, or import() where it is used.`,
  );
});

/** A build with one file for every page and one for each. */
function built(files, write = JSON.stringify) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'first-files-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(
    path.join(dist, 'index.html'),
    '<title>x</title><script src="/assets/boot-0123456789.js"></script><link rel="modulepreload" crossorigin href="/assets/start.js"><link rel="icon" href="/icon.png">',
  );
  fs.writeFileSync(path.join(dist, 'assets', 'boot-0123456789.js'), `(function () { var files = ${write(files.list)}; })();`);
  for (const [name, text] of Object.entries(files.texts)) fs.writeFileSync(path.join(dist, 'assets', name), text);
  return dist;
}
const words = (n) => Array.from({ length: n }, (_, i) => `var a${i * 7919}=${i ** 3};`).join('');

test('it counts what every page starts with, what the page asks for beside it, and nothing twice', () => {
  const list = {
    desk: ['/assets/desk.js', '/assets/start.js', '/assets/one.woff2'],
    home: ['/assets/home.js'],
    phone: ['/assets/home.js'],
    door: ['/assets/home.js'],
  };
  const texts = {
    'start.js': words(400),
    'desk.js': words(200),
    'home.js': words(100),
    'one.woff2': 'x'.repeat(900),
    'nobody.js': words(900),
  };
  const dist = built({ list, texts });
  try {
    const now = firstFiles(dist);
    const boot = fs.statSync(path.join(dist, 'assets', 'boot-0123456789.js')).size;
    assert.equal(now.desk.scripts, texts['start.js'].length + texts['desk.js'].length + boot);
    assert.equal(now.home.scripts, texts['start.js'].length + texts['home.js'].length + boot);
    assert.ok(now.desk.packed > 900 && now.desk.packed < now.desk.scripts);
    // The packer writes a long list as one text that it cuts, as soon as that is shorter.
    const cut = (all) =>
      `{${Object.entries(all).map(([page, names], i) => `${page}:${i % 2 ? `\`${names}\`.split(\`,\`)` : JSON.stringify(names)}`)}}`;
    const again = firstFiles(built({ list, texts }, cut));
    for (const page of Object.keys(list))
      assert.ok(Math.abs(again[page].scripts - now[page].scripts) < 100, `${page} is counted as before`);
    delete list.door;
    assert.throws(() => firstFiles(built({ list, texts })), /of 3 pages/);
  } finally {
    fs.rmSync(dist, { recursive: true });
  }
});

test('a page that grew is refused, one that shrank is written down, and no number ever rises', () => {
  const was = { desk: { packed: 1000, scripts: 4000 }, home: { packed: 2000, scripts: 9000 } };
  const now = { desk: { packed: 1000 * (1 + ROOM) + 1, scripts: 4000 }, home: { packed: 1500, scripts: 9001 } };
  assert.deepEqual(tooHeavy(now, was), ['desk: 1011 bytes over the line before it stands, 11 more than the 1000 it may have']);
  assert.deepEqual(lowered(now, was), { desk: { packed: 1000, scripts: 4000 }, home: { packed: 1500, scripts: 9000 } });
  assert.equal(tooHeavy({ door: { packed: 1, scripts: 1 } }, was).length, 2);
});

test('what grew is told by its page and by its source, the most first', () => {
  const was = { desk: { packed: 1000 }, home: { packed: 2000 } };
  assert.deepEqual(grown({ desk: { packed: 1200 }, home: { packed: 1900 } }, was), [
    { page: 'desk', now: 1200, by: 200 },
    { page: 'home', now: 1900, by: -100 },
  ]);
  assert.deepEqual(
    from({ a: { size: 90, packed: 30 }, b: { size: 100, packed: 40 }, c: { size: 9, packed: 3 } }, { a: { size: 90 }, b: { size: 50 } }),
    [
      { file: 'b', by: 20 },
      { file: 'c', by: 3 },
    ],
  );
});

// Catches: two changes that don't build together reach main, and every repair is stopped because main can't be weighed.
test('a main that can’t be built is passed over for the commit before it, and a build that never works stops', async () => {
  const asked = [],
    weighOne = async (commit) => {
      asked.push(commit);
      if (commit !== 'good') throw new Error(`${commit} does not build`);
      return 'its weight';
    };
  assert.equal(await firstWeighed(['good', 'older'], weighOne), 'its weight');
  assert.deepEqual(asked.splice(0), ['good']);
  assert.equal(await firstWeighed(['bad', 'worse', 'good', 'older'], weighOne, () => {}), 'its weight');
  assert.deepEqual(asked, ['bad', 'worse', 'good']);
  await assert.rejects(
    firstWeighed(['bad', 'worse'], weighOne, () => {}),
    /^Error: bad does not build$/,
  );
});
