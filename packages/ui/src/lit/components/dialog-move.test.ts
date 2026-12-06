import { describe, expect, it } from 'vitest';
import { keptInView } from './b2-basics.js';

describe('keptInView: where a moved dialog comes to rest', () => {
  it('keeps a moved box whole in the window, and a box larger than it by its start edge', () => {
    const box = { left: 100, top: 150, right: 600, bottom: 700 };
    const desk = { width: 1710, height: 985 };
    expect(keptInView({ at: { x: 0, y: 0 }, by: { x: -40, y: 60 } }, box, desk)).toEqual({ x: -40, y: 60 });
    expect(keptInView({ at: { x: 0, y: 0 }, by: { x: -500, y: 900 } }, box, desk)).toEqual({ x: -100, y: 285 });
    expect(keptInView({ at: { x: 5, y: 5 }, by: { x: 2000, y: -900 } }, box, desk)).toEqual({ x: 1115, y: -145 });
    expect(
      keptInView({ at: { x: 0, y: 0 }, by: { x: 50, y: 50 } }, { left: 10, top: 10, right: 500, bottom: 900 }, { width: 390, height: 844 }),
    ).toEqual({ x: -10, y: -10 });
  });
});
