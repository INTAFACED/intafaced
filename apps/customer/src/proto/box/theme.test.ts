import { describe, expect, it } from 'vitest';
import { BUILT_IN, contrast, glassOver, linkOf, jsonOf, parseTheme, readLook, readableOnTag, styleOf, themeInUse, upDownOf } from './theme';

const dark = BUILT_IN[0]!;
const light = BUILT_IN[1]!;
const apart = (a: string, b: string) =>
  Math.max(...[1, 3, 5].map((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))));

const CORRECTED = [
  ['dark', '#c00000', '#dd0000'],
  ['dark', '#800000', '#d50001'],
  ['dark', '#400000', '#cf0001'],
  ['dark', '#000000', '#636363'],
  ['light', '#ff6363', '#f90200'],
  ['light', '#ffa0a0', '#ff2525'],
  ['light', '#ffe0e0', '#ff4242'],
  ['light', '#ffffff', '#8d8d8d'],
] as const;

const GLASS = [
  ['dark', '#808080', '#2d2f30', '#424344', '#444647', '#4b4d4e'],
  ['dark', '#ffffff', '#4a4c4d', '#5c5e5e', '#595b5c', '#646668'],
  ['dark', '#000000', '#121415', '#292b2c', '#2d2f30', '#2f3233'],
  ['light', '#808080', '#dadbdc', '#c5c5c6', '#f1f2f3', '#e8e9ea'],
  ['light', '#ffffff', '#f2f3f4', '#dadbdc', '#fafbfb', '#f3f4f5'],
  ['light', '#000000', '#bcbebf', '#aaabac', '#e5e6e7', '#dbddde'],
] as const;

describe('the theme', () => {
  // Catches: a weak colour corrected to another colour than the one measured
  it.each(CORRECTED)('in a %s theme %s is written as %s, within 2 of 255', (appearance, set, shown) => {
    const { background } = (appearance === 'dark' ? dark : light).color;
    expect(apart(readableOnTag(set, background, appearance), shown)).toBeLessThanOrEqual(2);
  });

  // Catches: the correction changing a colour that could already be read
  it('keeps a readable colour as it was set', () => {
    expect(readableOnTag(dark.color.red, dark.color.background, 'dark')).toBe(dark.color.red);
    expect(readableOnTag(light.color.red, light.color.background, 'light')).toBe(light.color.red);
  });

  // Catches: the window, a chosen row, the menu or the bar drawn in another shade than measured
  it.each(GLASS)('the %s glass over %s gives the measured colours, within 4 of 255', (appearance, behind, ...measured) => {
    const { plain, selected, menu, bar } = glassOver(appearance === 'dark' ? dark : light, behind);
    [plain, selected, menu, bar].forEach((c, i) => expect(apart(c, measured[i]!), `${i}: ${c}`).toBeLessThanOrEqual(4));
  });

  // Catches: up and down swapped by the wrong switch, or a price colour too weak to read on the window
  it.each([dark, light])('$name: one switch swaps up and down, and each stays readable', (t) => {
    expect(upDownOf(t, 'red-up')).toEqual({ up: t.semantic.down, down: t.semantic.up });
    for (const scheme of ['green-up', 'red-up', 'colorblind'] as const) {
      const style = styleOf(t, scheme);
      expect(style['--bx-up']).not.toBe(style['--bx-down']);
      for (const name of ['--bx-up', '--bx-down'] as const)
        expect(contrast(style[name]!, style['--bx-plate']!), `${scheme} ${name}`).toBeGreaterThanOrEqual(4.45);
    }
  });

  // Catches: text that cannot be read after someone picks a background close to it
  it.each([
    ['light', { background: '#1a0b2e' }],
    ['dark', { background: '#ffffff' }],
    ['dark', { text: '#111111' }],
  ] as const)('a %s theme with %o still shows readable text, prices and warnings', (appearance, change) => {
    const t = appearance === 'dark' ? dark : light;
    const style = styleOf({ ...t, color: { ...t.color, ...change } }, 'green-up');
    for (const name of ['--bx-text', '--bx-up', '--bx-down', '--bx-warn'] as const)
      expect(contrast(style[name]!, style['--bx-plate']!), name).toBeGreaterThanOrEqual(4.4);
  });

  // Catches: a theme changed by sending it to someone, or a link that points anywhere but this app
  it('comes back the same from its link and from its JSON', () => {
    const own = { ...dark, name: 'Nuit d’été ★', desk: { canvas: '#060708' } };
    const link = linkOf(own, 'https://trial.test');
    expect(new URL(link).origin).toBe('https://trial.test');
    for (const text of [link, jsonOf(own)]) expect(JSON.parse(jsonOf(parseTheme(text)!))).toEqual(JSON.parse(jsonOf(own)));
  });

  // Catches: a broken or hostile file installed as a theme
  it.each([
    '',
    'hello',
    '{}',
    '[]',
    jsonOf(dark).replace('#59d499', 'url(https://x.test)'),
    jsonOf(dark).replace('intafaced.theme/1', 'other/1'),
    `https://x.test/#box-theme=%%%`,
  ])('refuses text that is not a theme: %s', (text) => {
    expect(parseTheme(text)).toBeNull();
  });

  // Catches: a saved look that names a missing theme leaving the box without colours
  it('falls back to the built-in theme, and follows the system unless told otherwise', () => {
    const look = readLook('{"dark":"own-9","light":"dark","scheme":"x"}');
    expect(themeInUse(look, true).id).toBe('dark');
    expect(themeInUse(look, false).id).toBe('light');
    expect(themeInUse({ ...look, appearance: 'light' }, true).id).toBe('light');
    expect(readLook('not json')).toEqual(readLook(null));
  });
});
