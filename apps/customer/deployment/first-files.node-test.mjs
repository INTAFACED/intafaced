// What a person downloads before a page can stand only ever goes down. It runs after the build, on the files that would be deployed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { firstFiles, LIMITS, lowered, ROOM, tooHeavy } from './first-files.mjs';

const limits = JSON.parse(fs.readFileSync(LIMITS, 'utf8'));

test('no page of the app is heavier than it was', () => {
  const heavy = tooHeavy(firstFiles(), limits);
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
