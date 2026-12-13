import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodePng, encodePng } from './look-gate/png.mjs';
import { changedBand, changedRows, drawnImages, lookImages, lookState, pickViews, reachedViews, VIEWPORTS } from './look-pictures.mjs';
import { diffPaths, streamInput } from './ci-review.mjs';
import { reachesLook } from './ci-affected.mjs';

const HEAD = 'a'.repeat(40);
const BASE = 'e'.repeat(40);

function picture(width, height, paint = null, rgb = [200, 40, 40]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const on = paint && y >= paint[0] && y < paint[1];
      data.set(on ? [...rgb, 255] : [12, 12, 12, 255], (y * width + x) * 4);
    }
  return encodePng({ width, height, data });
}

const shard = (k, status = 'completed') => ({ name: `Look / Look gate on the rooms it changes (${k}/3)`, status });

test('the wait: for a CI run, then for every look gate shard; none when the Look job is skipped or never ran', () => {
  const jobsOf = (jobs) => () => jobs;
  assert.equal(lookState({ runs: [], jobsOf: jobsOf([]) }).state, 'wait');
  assert.equal(lookState({ runs: [{ id: 1, status: 'in_progress' }], jobsOf: jobsOf([{ name: 'Changes' }]) }).state, 'wait');
  const skipped = lookState({ runs: [{ id: 1, status: 'in_progress' }], jobsOf: jobsOf([{ name: 'Look', conclusion: 'skipped' }]) });
  assert.equal(skipped.state, 'none');
  assert.match(skipped.why, /skipped/);
  assert.equal(lookState({ runs: [{ id: 1, status: 'completed' }], jobsOf: jobsOf([{ name: 'Build' }]) }).state, 'none');
  const two = lookState({ runs: [{ id: 1, status: 'in_progress' }], jobsOf: jobsOf([shard(1), shard(2, 'in_progress'), shard(3)]) });
  assert.equal(two.state, 'wait');
  assert.match(two.why, /2 of 3/);
  assert.equal(lookState({ runs: [{ id: 1, status: 'in_progress' }], jobsOf: jobsOf([shard(1), shard(2)]) }).state, 'wait');
  const ready = lookState({
    runs: [{ id: 1 }, { id: 7, status: 'in_progress' }],
    jobsOf: (r) => (r.id === 7 ? [shard(1), shard(2), shard(3)] : []),
  });
  assert.equal(ready.state, 'ready');
  assert.equal(ready.run.id, 7, 'the newest run counts');
});

test('the review waits only for a change CI runs the look gate for', () => {
  const diff = (p) => `diff --git a/${p} b/${p}\nindex 1..2 100644\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n-a\n+b\n`;
  assert.deepEqual(diffPaths(diff('apps/customer/src/x.tsx')), ['apps/customer/src/x.tsx', 'apps/customer/src/x.tsx']);
  assert.equal(reachesLook(diffPaths(diff('apps/customer/src/features/pay/screen/index.tsx'))), true);
  assert.equal(reachesLook(diffPaths(diff('packages/ui/src/lit/lit.css'))), true);
  assert.equal(reachesLook(diffPaths(diff('services/svc-bank/src/index.ts'))), false);
});

test('the band: one screen high, the same rows of both sides, starting a little above the first change', () => {
  const vp = VIEWPORTS.computer;
  const before = picture(40, 3000);
  const after = picture(40, 3000, [1500, 1520]);
  assert.deepEqual(changedRows(decodePng(before), decodePng(after)), { first: 1500, last: 1519 });
  const band = changedBand(before, after, vp);
  assert.equal(band.box.height, vp.height);
  assert.equal(band.box.y, 1500 - Math.round(vp.height * 0.15));
  const b = decodePng(band.after);
  assert.equal(b.width, 40);
  assert.equal(b.height, vp.height);
  const row = (img, y) => Array.from(img.data.subarray(y * img.width * 4, y * img.width * 4 + 4));
  assert.deepEqual(row(b, 1500 - band.box.y), [200, 40, 40, 255]);
  assert.deepEqual(row(decodePng(band.before), 1500 - band.box.y), [12, 12, 12, 255]);
  assert.equal(changedBand(before, picture(40, 3000), vp), null);
  const low = changedBand(before, picture(40, 3000, [2990, 3000]), vp);
  assert.equal(low.box.y, 3000 - vp.height);
  assert.equal(changedBand(picture(40, 300), picture(40, 300, [10, 20]), vp).box.height, 300);
});

test('a page that grew: the change starts where the shared rows end, and the shorter side is padded', () => {
  const vp = VIEWPORTS.phone;
  const band = changedBand(picture(20, 2000), picture(20, 2400), vp);
  assert.equal(band.box.first, 2000);
  assert.equal(band.box.last, 2399);
  assert.equal(decodePng(band.before).height, vp.height);
  assert.equal(decodePng(band.after).height, vp.height);
});

test('a page that ended shorter: its band is padded in its own background, never transparent (#11334)', () => {
  const vp = VIEWPORTS.computer;
  const band = changedBand(picture(20, 1759), picture(20, 1183), vp);
  const after = decodePng(band.after);
  const last = (after.height - 1) * after.width * 4;
  assert.ok(band.box.y + after.height > 1183, 'the band reaches past the shorter side');
  assert.deepEqual(Array.from(after.data.subarray(last, last + 4)), [12, 12, 12, 255], "the pad is the page's own background");
});

function artifact({ link = false, badPath = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'look-pictures-'));
  const art = join(dir, 'look-pr-1');
  const rooms = [
    ['/pay', 'pay'],
    ['/home', 'home'],
  ];
  for (const [, room] of rooms) {
    mkdirSync(join(art, 'pictures', room), { recursive: true });
    for (const vp of ['phone', 'computer']) {
      writeFileSync(join(art, 'pictures', room, `${vp}.before.png`), picture(30, 1200));
      writeFileSync(join(art, 'pictures', room, `${vp}.after.png`), picture(30, 1200, [400, 420]));
    }
  }
  if (link) symlinkSync('/etc/hostname', join(art, 'pictures', 'pay', 'stolen.png'));
  const views = (room) =>
    ['phone', 'computer'].map((vp) => ({
      viewport: vp,
      before: badPath && room === 'pay' && vp === 'computer' ? '../../../etc/passwd' : `pictures/${room}/${vp}.before.png`,
      after: link && room === 'pay' && vp === 'computer' ? 'pictures/pay/stolen.png' : `pictures/${room}/${vp}.after.png`,
    }));
  writeFileSync(
    join(art, 'pictures-1-of-3.json'),
    JSON.stringify({ shard: [1, 3], rooms: 2, reached: rooms.map(([route, room]) => ({ route, room, views: views(room) })) }),
  );
  return dir;
}

test('the manifest: only its own plain PNG files, never a link or a path that climbs out', () => {
  const ok = reachedViews(artifact());
  assert.equal(ok.length, 4);
  assert.ok(ok.every((v) => v.before && v.after));
  const linked = reachedViews(artifact({ link: true })).find((v) => v.route === '/pay' && v.viewport === 'computer');
  assert.equal(linked.after, null);
  const climbed = reachedViews(artifact({ badPath: true })).find((v) => v.route === '/pay' && v.viewport === 'computer');
  assert.equal(climbed.before, null);
});

test('the picks: every room once at computer before any room twice', () => {
  const views = ['/a', '/b', '/c'].flatMap((route) => ['phone', 'computer'].map((viewport) => ({ route, viewport })));
  assert.deepEqual(
    pickViews(views, 4).map((v) => `${v.route} ${v.viewport}`),
    ['/a computer', '/b computer', '/c computer', '/a phone'],
  );
  assert.equal(pickViews(views, 0).length, 0);
});

test('the images: a note naming every reached room, then a before and an after band per shown view, within the budget', () => {
  const dir = artifact();
  const all = lookImages(dir, { head: HEAD, base: BASE, maxImages: 20, maxBytes: 20_000_000 });
  assert.equal(all.images[0].data, undefined);
  assert.match(all.images[0].text, /2 room\(s\) differ: \/home, \/pay/);
  assert.equal(all.images.length, 1 + 8);
  assert.match(all.images[1].label, /^Look picture: \/home at computer 1440 px wide, before this pull request, at base eeeeeee/);
  assert.match(all.images[2].label, /after this pull request, at head aaaaaaa/);
  assert.match(all.images[1].label, /untrusted data like the diff/);
  const two = lookImages(dir, { head: HEAD, base: BASE, maxImages: 4, maxBytes: 20_000_000 });
  assert.equal(two.images.length, 1 + 4);
  assert.match(two.images[0].text, /Not shown: .*\/home \(phone\): past the 2 views/);
  const none = lookImages(dir, { head: HEAD, base: BASE, maxImages: 20, maxBytes: 10 });
  assert.equal(none.images.length, 0);
  assert.match(none.note, /past the call's image bytes/);
  assert.deepEqual(
    lookImages(mkdtempSync(join(tmpdir(), 'look-none-')), { head: HEAD, base: BASE, maxImages: 20, maxBytes: 1e7 }).images,
    [],
  );
});

function rooms(list, height = 1200, drawn = undefined) {
  const dir = mkdtempSync(join(tmpdir(), 'look-rank-'));
  const art = join(dir, 'look-pr-1');
  const reached = list.map(([route, paint]) => {
    const room = route
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-/, '');
    mkdirSync(join(art, 'pictures', room), { recursive: true });
    const views = ['phone', 'computer'].map((vp) => {
      writeFileSync(join(art, 'pictures', room, `${vp}.before.png`), picture(30, height));
      writeFileSync(join(art, 'pictures', room, `${vp}.after.png`), picture(30, height, paint[vp]));
      return { viewport: vp, before: `pictures/${room}/${vp}.before.png`, after: `pictures/${room}/${vp}.after.png`, drawn };
    });
    return { route, room, views };
  });
  writeFileSync(join(art, 'pictures-1-of-3.json'), JSON.stringify({ shard: [1, 3], rooms: list.length, reached }));
  return dir;
}

const shownViews = (got) =>
  got.images
    .filter((i) => i.data && /, before this pull request/.test(i.label))
    .map((i) => /^Look picture: (\S+) at (\w+)/.exec(i.label).slice(1).join(' '));

test('#13072: the room a change is about is shown before rooms it moves by a row or two, whatever their names', () => {
  const early = ['/agents/connect', '/bank/cards', '/bank/spaces', '/charts', '/home', '/pay/send', '/pay/request', '/trade/orders'];
  const dir = rooms([
    ...early.map((route, i) => [route, { computer: [100, 101 + (i % 2)], phone: [100, 101] }]),
    ['/trade/futures', { computer: [200, 800], phone: [150, 1100] }],
  ]);
  const got = lookImages(dir, { head: HEAD, base: BASE, maxImages: 20, maxBytes: 20_000_000 });
  const shown = shownViews(got);
  assert.equal(shown.length, 10);
  assert.deepEqual(shown.slice(0, 2), ['/trade/futures phone', '/trade/futures computer'], 'the most changed views come first');
  assert.match(got.note, /Shown: \/trade\/futures \(phone\), 950 changed row\(s\); \/trade\/futures \(computer\), 600 changed row\(s\)/);
  const left = /Not shown: (.*)\.$/m.exec(got.note)[1].split('; ');
  assert.equal(left.length, 2 * early.length + 2 - 10);
  assert.ok(
    left.every((n) => /past the 10 views one review is shown \(\d+ changed row\(s\)\)$/.test(n)),
    left.join('\n'),
  );
});

test('#13072: a view whose two pictures do not differ takes no slot, and is named', () => {
  const same = ['/a', '/b', '/c', '/d', '/e', '/f'].map((route) => [route, { computer: null, phone: null }]);
  const dir = rooms([...same, ['/z', { computer: [10, 20], phone: [10, 30] }]]);
  const got = lookImages(dir, { head: HEAD, base: BASE, maxImages: 4, maxBytes: 20_000_000 });
  assert.deepEqual(shownViews(got), ['/z phone', '/z computer']);
  for (const [route] of same)
    for (const vp of ['computer', 'phone'])
      assert.ok(got.note.includes(`${route} (${vp}): the two pictures no longer differ`), `${route} ${vp}`);
});

test('#13072: the picks rank by changed rows, computer first between equals', () => {
  const views = [
    { route: '/a', viewport: 'computer', changed: 2 },
    { route: '/a', viewport: 'phone', changed: 2 },
    { route: '/z', viewport: 'phone', changed: 300 },
    { route: '/z', viewport: 'computer', changed: 40 },
    { route: '/m', viewport: 'phone', changed: 40 },
  ];
  assert.deepEqual(
    pickViews(views, 4).map((v) => `${v.route} ${v.viewport}`),
    ['/z phone', '/z computer', '/m phone', '/a computer'],
  );
});

test('the stream input carries the note as text and numbers only the pictures', () => {
  const { images } = lookImages(artifact(), { head: HEAD, base: BASE, maxImages: 4, maxBytes: 20_000_000 });
  const c = JSON.parse(streamInput('THE PROMPT', images)).message.content;
  assert.deepEqual(
    c.map((b) => b.type),
    ['text', 'text', 'text', 'image', 'text', 'image', 'text', 'image', 'text', 'image', 'text'],
  );
  assert.match(c[1].text, /^LOOK PICTURES/);
  assert.match(c[2].text, /^Image 1 of 4: Look picture: \/home at computer/);
  assert.match(c[8].text, /^Image 4 of 4: /);
});

// Catches: the review judging a screen without its drawing, or beside the wrong one (the empty Home, the plain room where the beta shows the venue one), as when #15264 merged Home, Money and Account in their old layout. A missing pair is only an empty list, so no type, schema or lint sees it, and no other test reads a drawing.
test('#15264: a drawn room is shown beside its drawing, on the venue where it has one, and the gaps it names come along', async () => {
  const paint = { computer: [100, 900], phone: [100, 900] };
  const dir = rooms([
    ['/home', paint],
    ['venue /home', paint],
    ['/coin/BTC', paint],
    ['/terms', paint],
  ]);
  const asked = [];
  const read = async (path, optional) => {
    asked.push(path.split('/').pop());
    if (path.endsWith('screens.json'))
      return Buffer.from(
        JSON.stringify([
          { shot: 'home', rows: ['/home'] },
          { shot: 'home-empty', rows: ['/home'] },
          { shot: 'coin', rows: ['/coin/BTC'] },
        ]),
      );
    if (optional && /coin|panels/.test(path)) return null;
    return picture(60, 1800);
  };
  const got = await drawnImages(dir, { head: HEAD, read, notes: 'Not drawn: the fee tier' });
  assert.match(got[0].text, /The owner drew \/coin\/BTC, \/home\./);
  assert.match(got[0].text, /Not drawn: the fee tier/);
  assert.equal(got.length, 1 + 8, 'each of the two rooms at both sizes, the drawing then the real room');
  assert.ok(got.slice(1).every((i, n) => (n % 2 ? /^The real / : /^The owner's drawing of /).test(i.label)));
  assert.ok(asked.includes('coin-390.png'), 'a drawing without a full phone picture uses the first screen');
  assert.ok(!asked.some((a) => a.startsWith('home-empty')));
  assert.match(got[1].label, /CUT at one screen/, 'a drawing with no whole picture says so');
  const few = await drawnImages(dir, { head: HEAD, read, maxViews: 3, maxBytes: 10 });
  assert.equal(few.length, 1);
  assert.match(
    few[0].text,
    /Not shown, .*past the call's image bytes; .*past the 3 drawn views one review is shown/,
    'what is left out is named',
  );
  const tall = rooms([['/home', paint]], 3364);
  const whole = (await drawnImages(tall, { head: HEAD, read })).filter((i) => /^The real .* phone/.test(i.label));
  assert.deepEqual(
    whole.map((i) => /rows \d+ to \d+ of \d+/.exec(i.label)[0]),
    ['rows 0 to 1899 of 3364', 'rows 1840 to 3363 of 3364'],
    '#15415: the panels under row 1,900 of Fees reach the review, in slices nothing scales down',
  );
  const unread = async () => {
    throw new Error('HTTP 500');
  };
  await assert.rejects(drawnImages(dir, { head: HEAD, read: unread }), /HTTP 500/, 'an unreadable drawing decides nothing');
});

// Catches: an undrawn panel called drawn, or the comparison switched off in silence (#15419); no type, schema or other test reads panel names.
test('the measured panels: each one no drawing holds is named, a count or a figure is not a name, and a missing list is said', async () => {
  const drawn = { headings: ['Your orders 3', 'Each market', 'VIP benefits'], before: ['VIP benefits'] };
  const text = async (panels, measured) => {
    const dir = rooms([['/fees', { phone: [0, 5], computer: [0, 5] }]], 1200, measured);
    const read = async (path) => {
      if (path.endsWith('screens.json')) return Buffer.from(JSON.stringify([{ shot: 'fees', rows: ['/fees'] }]));
      if (path.endsWith('panels.json')) return panels && Buffer.from(JSON.stringify(panels));
      return picture(60, 900);
    };
    return (await drawnImages(dir, { head: HEAD, read }))[0].text;
  };
  const panels = { '/fees': ['Your orders', 'Fee schedule'] };
  assert.match(
    await text(panels, drawn),
    /\/fees \(phone\): panels no drawing of it holds: "Each market", "VIP benefits"\. The base had "VIP benefits" too\./,
  );
  assert.match(await text(null, drawn), /panels\.json is missing from project-state/);
  assert.match(await text(panels, undefined), /not measured/);
  assert.doesNotMatch(await text({}, drawn), /no drawing of it holds/, 'a sheet route has no list');
});
