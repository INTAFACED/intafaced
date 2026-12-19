import { describe, expect, it } from 'vitest';
import { contrastRatio, deltaE2000, parseColour } from '../../lit/colour.js';
import { marketStart } from '../market-colours.js';
import { deskValues as v } from './desk-values.js';
import { desk } from './desk.js';
import { flatten } from './shape.js';

const on = (lift: string) => flatten(lift, v.planes.panel);
const grounds = {
  canvas: v.planes.canvas,
  panel: v.planes.panel,
  well: v.planes.well,
  'a row under the pointer': on(v.lift.hover),
  'a control': on(v.lift.control),
};

describe("the desk's values", () => {
  // Catches: a text tone or a ground nudged until small words can't be read, which no type, lint or picture check refuses.
  it('every tone reads at 4.5:1 or more where it may be used; the faint one is not for controls', () => {
    const { strong, body, quiet, faint } = v.text;
    const tones = { strong, body, quiet, up: marketStart.up, down: marketStart.down, warn: v.warn, danger: v.palette.red };
    for (const [tone, colour] of Object.entries(tones))
      for (const [ground, plane] of Object.entries(grounds))
        expect(contrastRatio(colour, plane), `${tone} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    for (const ground of ['canvas', 'panel', 'well', 'a row under the pointer'] as const)
      expect(contrastRatio(faint, grounds[ground]), `faint on ${ground}`).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v.notice.ink, v.notice.fill), 'the disconnected notice').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(v.text.onLight, v.text.strong), 'the review key').toBeGreaterThanOrEqual(4.5);
  });

  // Catches: two study or link colours given one value, so two indicators on a chart, or two linked panels, can't be told apart.
  it('every study and link colour is its own, and reads as words on a panel', () => {
    const roles = ['study-1', 'study-2', 'study-3', 'link-1', 'link-2', 'link-3', 'link-4'] as const;
    for (const [i, role] of roles.entries()) {
      expect(contrastRatio(desk.root[role], v.planes.panel), role).toBeGreaterThanOrEqual(4.5);
      for (const other of roles.slice(i + 1))
        expect(deltaE2000(desk.root[role], desk.root[other]), `${role} and ${other}`).toBeGreaterThan(8);
    }
  });

  // Catches: a glow made stronger until the faint words under its brightest point wash out.
  it('the faint tone still reads at 4.5:1 with the glow at its brightest over it', () => {
    const peak = v.glow.over.stops[0][0];
    const screen = (hex: string, hue: string) => {
      const light = parseColour(hue);
      return `#${parseColour(hex)
        .map((c, i) => Math.round(255 - ((255 - c) * (255 - light[i]! * peak)) / 255))
        .map((c) => c.toString(16).padStart(2, '0'))
        .join('')}`;
    };
    for (const day of ['win', 'loss', 'stale'] as const) {
      const hue = v.glow[day];
      expect(contrastRatio(screen(v.text.faint, hue), screen(v.planes.panel, hue)), day).toBeGreaterThanOrEqual(4.5);
    }
  });

  // Catches: up and down put back into the theme, where a person's own choice could not reach them.
  it('up and down are nobody’s theme: they start from the market colours, and danger has its own red', () => {
    expect(JSON.stringify(Object.keys(v))).not.toMatch(/up|down/i);
    expect([desk.root.up, desk.root['up-text']]).toEqual([marketStart.up, marketStart.up]);
    expect([desk.root.down, desk.root['down-text']]).toEqual([marketStart.down, marketStart.down]);
    expect(desk.root['error-text']).toBe(v.palette.red);
  });

  // Catches: a nudge to the shipped green or red that people who can't tell red from green would read as one colour; the app's own distance test doesn't cover the desk's pair.
  it('up and down stay as far apart for people who can’t tell red from green as the pair the owner picked is (11.9)', () => {
    const linear = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
    const back = (c: number) => {
      const x = Math.max(0, Math.min(1, c));
      return Math.round((x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055) * 255);
    };
    const seenBy = (hex: string, m: readonly (readonly number[])[]) => {
      const rgb = parseColour(hex).map(linear);
      return `#${m
        .map((row) =>
          back(row.reduce((sum, k, i) => sum + k * rgb[i]!, 0))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')}`;
    };
    const eyes = {
      deuteranopia: [
        [0.367322, 0.860646, -0.227968],
        [0.280085, 0.672501, 0.047413],
        [-0.01182, 0.04294, 0.968881],
      ],
      protanopia: [
        [0.152286, 1.052583, -0.204868],
        [0.114503, 0.786281, 0.099216],
        [-0.003882, -0.048116, 1.051998],
      ],
    };
    for (const [eye, m] of Object.entries(eyes))
      expect(deltaE2000(seenBy(marketStart.up, m), seenBy(marketStart.down, m)), eye).toBeGreaterThanOrEqual(11.8);
  });

  // Catches: a colour or size typed into the mapping, past the file every value is read from.
  it('every colour and size the set hands out is one of the values, or is worked out from them', () => {
    const atoms = (set: unknown) =>
      (JSON.stringify(set).match(/#[0-9a-f]{6}\b|rgba?\([^)]*\)|(?<![\w.$-])(?!1px\b)\d*\.?\d+(?:px|rem|ms)\b/gi) ?? []).map((x) =>
        x.toLowerCase(),
      );
    const glow = (['win', 'loss', 'stale'] as const).flatMap((day) =>
      [...v.glow.behind.stops, ...v.glow.over.stops].map(([share]) => v.glow[day].replace('rgb(', 'rgba(').replace(')', `, ${share})`)),
    );
    const known = new Set([...atoms(v), ...atoms(marketStart), ...glow, grounds['a row under the pointer'], grounds['a control']]);
    const { root, type, olderText, own } = desk;
    expect(atoms({ root, type, olderText, own }).filter((x) => !known.has(x))).toEqual([]);
    expect(atoms({ planted: '#123456 13.5px' }).filter((x) => !known.has(x))).toEqual(['#123456', '13.5px']);
  });
});
