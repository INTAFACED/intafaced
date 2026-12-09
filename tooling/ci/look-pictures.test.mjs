// The look gate's pictures for the CI review (#9325), offline: when the review waits for CI's look job, which pictures
// it trusts, the band it cuts from each, which views it shows within its budget, and how they reach the reviewer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodePng, encodePng } from './look-gate/png.mjs';
import { changedBand, lookImages, pickViews, VIEWPORTS } from './look-pictures.mjs';

const HEAD = 'a'.repeat(40);
const BASE = 'e'.repeat(40);

/** A solid picture, with rows [from, to) painted another colour. */
function picture(width, height, paint = null, rgb = [200, 40, 40]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const on = paint && y >= paint[0] && y < paint[1];
      data.set(on ? [...rgb, 255] : [12, 12, 12, 255], (y * width + x) * 4);
    }
  return encodePng({ width, height, data });
}

test('a page that ended shorter: its band is padded in its own background, never transparent (#11334)', () => {
  // /p2p/methods on #11333 (no app code changed): 1759 px before, 1183 after. A transparent pad (alpha 0) is drawn
  // white, a band the room never had.
  const vp = VIEWPORTS.computer;
  const band = changedBand(picture(20, 1759), picture(20, 1183), vp);
  const after = decodePng(band.after);
  const last = (after.height - 1) * after.width * 4;
  assert.ok(band.box.y + after.height > 1183, 'the band reaches past the shorter side');
  assert.deepEqual(Array.from(after.data.subarray(last, last + 4)), [12, 12, 12, 255], "the pad is the page's own background");
});

/** An artifact of rooms, each `[route, paint by viewport]`: `paint` is the after side's changed rows, null for none. */
function rooms(list) {
  const dir = mkdtempSync(join(tmpdir(), 'look-rank-'));
  const art = join(dir, 'look-pr-1');
  const reached = list.map(([route, paint]) => {
    const room = route.slice(1).replaceAll('/', '-');
    mkdirSync(join(art, 'pictures', room), { recursive: true });
    const views = ['phone', 'computer'].map((vp) => {
      writeFileSync(join(art, 'pictures', room, `${vp}.before.png`), picture(30, 1200));
      writeFileSync(join(art, 'pictures', room, `${vp}.after.png`), picture(30, 1200, paint[vp]));
      return { viewport: vp, before: `pictures/${room}/${vp}.before.png`, after: `pictures/${room}/${vp}.after.png` };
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
  // #12991: the perp desk's redesign reached /trade/perps, but ten alphabetically earlier rooms a row or two apart
  // took every slot, so the review never saw the desk.
  const early = ['/agents/connect', '/bank/cards', '/bank/spaces', '/charts', '/home', '/pay/send', '/pay/request', '/trade/orders'];
  const dir = rooms([
    ...early.map((route, i) => [route, { computer: [100, 101 + (i % 2)], phone: [100, 101] }]),
    ['/trade/futures', { computer: [200, 800], phone: [150, 1100] }],
  ]);
  const got = lookImages(dir, { head: HEAD, base: BASE, maxImages: 20, maxBytes: 20_000_000 });
  const shown = shownViews(got);
  assert.equal(shown.length, 10);
  assert.deepEqual(shown.slice(0, 2), ['/trade/futures phone', '/trade/futures computer'], 'the most changed views come first');
  // Every view left out is still named, with how much it changed.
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
