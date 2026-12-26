import { expect, test } from 'vitest';
import { SEAT, STILL } from '../../app/boot';
import { kinds } from '../ui/desk/boxes/Boxes.tsx';
import { knows, ready } from '../ui/desk/boxes/desks.ts';
import { stand } from '../ui/desk/boxes/layout.ts';
import { takeFromFilm } from './from-film';

const run = <F>(script: string): F => new Function(`return ${script}`)() as F;

// Catches: boxes that stand beside the desk's own, so that the desk jumps when it comes, after somebody changed how one of these desks is laid out.
test.each(
  (['flow', 'open', 'trading', 'focus'] as const).flatMap((desk) =>
    [
      [1052, 700],
      [1160, 1100],
      [1263, 842],
      [1347, 900],
      [1626, 774],
      [1797, 842],
      [1829, 760],
      [1829, 869],
      [2021, 960],
      [2130, 1000],
      [2250, 1289],
      [1900, 780],
      [2286, 1131],
      [2990, 1400],
      [3020, 1200],
      [3048, 1548],
      [6095, 1583],
    ].map(([W, H]) => [desk, W!, H!] as const),
  ),
)('while the desk "%s" is on its way to a window of %i x %i, each empty box stands where its own will be', (which, W, H) => {
  const boxes = run<(desk: string, narrow: boolean, W: number, H: number) => number[][]>(STILL)(which, false, W, H),
    made = ready(which, W - 8, H - 62, kinds),
    // Between the bar above it (39) and the one below it (23), as ui/desk/desk.css has them.
    desk = [...stand(made.tree, { x: 4, y: 39, w: W - 8, h: H - 62 }, knows(made.boxes, kinds)).groups.values()];
  expect(boxes).toHaveLength(desk.length);
  for (const { x, y, w, h } of desk) {
    const off = Math.min(...boxes.map((box) => Math.max(...[x, y, w, h].map((is, i) => Math.abs(is - box[i]!)))));
    expect(off).toBeLessThan(3);
  }
});

// Catches: the boxes of one desk that another one then replaces in other places (#19090), after a press in the film got another meaning.
test('the empty boxes are those of the desk that the link opens', () => {
  const seat = run<(search: string) => string | null>(SEAT);
  const places =
    'home markets me trading charts focus search account settings desks add order positions orders history withdraw __proto__ constructor';
  for (const place of ['', ...places.split(' ').map((one) => `&place=${one}`)])
    for (const layout of ['', '&layout=1', '&layout=2', '&layout=3', '&layout=02']) {
      const search = `?from=film${place}${layout}`,
        left: string[] = [],
        film = takeFromFilm({ pathname: '/', search }, (to) => left.push(to), false)!;
      // Without a desk of its own a visitor begins on "Open charts" (`bolder`, front.tsx).
      expect([search, seat(search)]).toEqual([search, left[0] === '/trade/futures' ? (film.seat.desk ?? 'open') : null]);
    }
});
