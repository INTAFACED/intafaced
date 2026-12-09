import { describe, expect, it } from 'vitest';
import { OBSCURED_BOTTOM_VAR, OBSCURED_TOP_VAR, focusIsVisible, focusScroll, obscuredInsets, parseColor } from './index.js';

describe('contrast', () => {
  it('reads the colour forms the tokens use', () => {
    expect(parseColor('#3f7dff')).toEqual({ r: 63, g: 125, b: 255, a: 1 });
    expect(parseColor('#3f7dff80').a).toBeCloseTo(128 / 255, 5);
    expect(parseColor('rgba(245, 240, 235, 0.64)')).toEqual({ r: 245, g: 240, b: 235, a: 0.64 });
    expect(parseColor('rgb(10 20 30 / 50%)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
    expect(() => parseColor('color-mix(in srgb, red, blue)')).toThrow();
    expect(() => parseColor('rgba(0, 0, 0, 50)')).toThrow();
    expect(() => parseColor('rgb(300, 0, 0)')).toThrow();
    expect(() => parseColor('rgb(., 0, 0)')).toThrow('Not a colour');
    expect(() => parseColor('rgba(1.2.3, 0, 0, 1)')).toThrow('Not a colour');
    expect(parseColor('rgba(0, 0, 0, 50%)').a).toBe(0.5);
    expect(parseColor('rgba(0, 0, 0, .5)').a).toBe(0.5);
    expect(parseColor('rgba(1.5, 0.25, 10, 0.05)')).toEqual({ r: 1.5, g: 0.25, b: 10, a: 0.05 });
    expect(parseColor('rgb(0 0 0 / 7.5%)').a).toBeCloseTo(0.075, 10);
  });
});

describe('focus not obscured', () => {
  it('adds stacked bars per edge and ignores anything else', () => {
    expect(
      obscuredInsets([
        { edge: 'top', height: 56 },
        { edge: 'top', height: 61.5 },
        { edge: 'bottom', height: 88 },
        { edge: 'left', height: 40 },
        { edge: null, height: 10 },
        { edge: 'bottom', height: Number.NaN },
      ]),
    ).toEqual({ top: 117.5, bottom: 88 });
    expect(OBSCURED_TOP_VAR).toBe('--a11y-obscured-top');
  });

  it('counts a fixed bar from its edge of the screen, so a dock floating off the edge covers its gap', () => {
    // The phone dock: 56 high, floating 14 above the bottom, reaches 70 from it. The fixed top bar reaches 56; the
    // sticky risk band stacks its 40 under it.
    expect(
      obscuredInsets([
        { edge: 'top', height: 56, reach: 56 },
        { edge: 'top', height: 40 },
        { edge: 'bottom', height: 56, reach: 70 },
        { edge: 'bottom', height: 60, reach: 60 },
        { edge: 'bottom', height: 10, reach: Number.NaN },
      ]),
    ).toEqual({ top: 96, bottom: 70 });
    expect(OBSCURED_BOTTOM_VAR).toBe('--a11y-obscured-bottom');
  });

  it('scrolls a focused control clear of the bar that covers it, and leaves a clear one alone', () => {
    // The look gate's /trade/calendar at 200% text: the link at 684-700 under a dock that starts at 686.
    expect(focusScroll({ top: 684, bottom: 700 }, { topEdge: 48, bottomEdge: 686 })).toBe(22);
    expect(focusScroll({ top: 300, bottom: 320 }, { topEdge: 48, bottomEdge: 686 })).toBe(0);
    expect(focusScroll({ top: 40, bottom: 60 }, { topEdge: 48, bottomEdge: 686 })).toBe(-16);
    // Taller than the space between the bars: its top stays in view rather than its bottom.
    expect(focusScroll({ top: 100, bottom: 900 }, { topEdge: 48, bottomEdge: 686 })).toBe(44);
    expect(focusScroll({ top: 100, bottom: 110 }, { topEdge: 48, bottomEdge: 686 }, 0)).toBe(0);
    // Just fits between the bars, with too little spare for the clearance at both ends: it clears both, the spare split
    // (the look gate's /money venue table at 130% copy: 684 px between bars 84 and 773.75, its bottom at 775.72).
    const fit = focusScroll({ top: 91.72, bottom: 775.72 }, { topEdge: 84, bottomEdge: 773.75 });
    expect(91.72 - fit).toBeGreaterThanOrEqual(84);
    expect(775.72 - fit).toBeLessThanOrEqual(773.75);
    expect(fit).toBeCloseTo(4.845, 3);
  });

  it('moves the page for keyboard focus only, never under a pointer that pressed a control', () => {
    const focused = (visible: boolean) => ({ matches: (q: string) => q === ':focus-visible' && visible });
    expect(focusIsVisible(focused(true))).toBe(true);
    expect(focusIsVisible(focused(false))).toBe(false);
    // A browser that cannot answer counts it as keyboard focus, so the control still scrolls clear.
    const unknown = {
      matches: () => {
        throw new SyntaxError(':focus-visible');
      },
    };
    expect(focusIsVisible(unknown)).toBe(true);
  });
});
