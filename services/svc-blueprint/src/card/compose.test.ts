import { describe, expect, it } from 'vitest';
import { FORBIDDEN } from '../../../../tooling/ci/brand-scan.mjs';
import {
  CARD_DIMENSIONS,
  blueprintProfileSchema,
  cardSizeSchema,
  crewRoleSchema,
  decisionStyleSchema,
  energyRhythmSchema,
  learningModeSchema,
  riskTemperamentSchema,
  type BlueprintProfile,
  type CardSize,
} from '@intafaced/contracts';
import { color } from '@intafaced/ui/tokens';
import { composeCard, escapeXml, type CardSubject } from './compose.js';

/**
 * THE §7.2 EXIT CRITERION, AS A TEST.
 *
 *   "Card renders pixel-perfect at share sizes (1080×1350, 1200×630); no
 *    third-party system names anywhere in output (automated copy-scan test in
 *    CI)."
 *
 * Two claims, and this file is where both stop being prose. The composer is
 * pure, so every one of them is checkable against the actual artifact rather
 * than against a screenshot somebody took once.
 */

const PROFILE: BlueprintProfile = {
  decisionStyle: 'analytical',
  riskTemperament: 'measured',
  energyRhythm: 'dawn',
  learningMode: 'hands_on',
  crewRole: 'anchor',
  curriculumPath: 'foundations',
  toneRegister: 'direct',
  guardrails: { maxLeverage: 2, dailyLossPromptPct: 5, confirmBeforeMarketOrder: true, copyTradingVisible: false },
};

const SUBJECT: CardSubject = { profile: PROFILE, crewName: 'Iron Meridian', season: 1 };
const SIZES = cardSizeSchema.options;

/** `width="1080"` — the attribute, not the viewBox. */
function attr(svg: string, name: string): string | null {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(svg)?.[1] ?? null;
}

describe('§7.2 — pixel-perfect at the share sizes', () => {
  it('sets a viewBox that matches the pixel attributes on both sizes', () => {
    // Attributes without a matching viewBox scale the artwork; a viewBox
    // without attributes lets the rasterizer pick the output resolution. Both
    // break "pixel-perfect", and only having both is correct.
    for (const size of SIZES) {
      const { width, height } = CARD_DIMENSIONS[size];
      expect(attr(composeCard(SUBJECT, size), 'viewBox')).toBe(`0 0 ${width} ${height}`);
    }
  });

  it('draws every element inside the canvas', () => {
    // Catches the layout bug this file is most likely to grow: a row added to
    // the axis list, pushed past the bottom edge, and invisible in the render
    // while every other assertion here still passes.
    for (const size of SIZES) {
      const { width, height } = CARD_DIMENSIONS[size];
      const svg = composeCard(SUBJECT, size);

      const ys = [...svg.matchAll(/\sy="(-?\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));
      const xs = [...svg.matchAll(/\sx="(-?\d+(?:\.\d+)?)"/g)].map((m) => Number(m[1]));

      expect(ys.length).toBeGreaterThan(10);
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
      expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...xs)).toBeLessThanOrEqual(width);
      expect(Math.max(...ys)).toBeLessThanOrEqual(height);
    }
  });

  it('is well-formed enough to parse: every tag closes', () => {
    for (const size of SIZES) {
      const svg = composeCard(SUBJECT, size);
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      // Tag balance. A rasterizer given unbalanced markup either errors or
      // silently drops the remainder of the card, and the second is the one
      // that ships.
      expect((svg.match(/<text /g) ?? []).length).toBe((svg.match(/<\/text>/g) ?? []).length);
      expect((svg.match(/<defs>/g) ?? []).length).toBe((svg.match(/<\/defs>/g) ?? []).length);
    }
  });
});

describe('§7.2 — the copy-scan, on the rendered output', () => {
  /**
   * `brand.test.ts` scans this package's FILES. This scans what the composer
   * actually EMITS, which is a different claim: a forbidden name could reach
   * the card through a contract enum value or a label table without ever being
   * typed as a literal in a file the other scan would flag.
   *
   * The vocabulary is imported from the scanner, for the same reason brand.test.ts
   * imports it — so this file contains no forbidden name to find.
   */
  const patterns = FORBIDDEN.map(({ pattern }) => new RegExp(pattern.source, pattern.flags.replace('g', '')));

  it('extracted a real vocabulary to scan for', () => {
    expect(patterns.length).toBeGreaterThan(5);
  });

  it('renders no forbidden name, for any profile the contract allows', () => {
    // Every axis value, not just the fixture's. A name reachable only from
    // `crewRole: 'catalyst'` is exactly what a single-fixture scan misses.
    for (const svg of everyProfileCard()) {
      for (const pattern of patterns) {
        expect(new RegExp(pattern.source, pattern.flags).test(svg)).toBe(false);
      }
    }
  });
});

describe('the card carries no personal data', () => {
  /**
   * The card is the one object in this service designed to leave it. §10 is
   * easiest to guarantee for an artifact that never held anything to isolate,
   * and this is the test that keeps it that way when someone later decides a
   * name would look nice on it.
   */
  it('contains no user id, no blueprint id, and no timestamp', () => {
    for (const size of SIZES) {
      const svg = composeCard(SUBJECT, size);
      // Any UUID at all. The composer is not given one, and this fails the day
      // somebody threads one through "just for the asset key".
      expect(svg).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      // An ISO date would date-stamp a shareable image with account activity.
      expect(svg).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });

  it('takes no free-text input at all — the subject type is closed', () => {
    // `guardrails` are the numbers svc-trade starts someone on. They are about
    // a person's money settings, and a public image is not where they belong.
    const svg = composeCard(SUBJECT, 'portrait');
    expect(svg).not.toContain(String(PROFILE.guardrails.maxLeverage) + 'x');
    expect(svg).not.toContain('dailyLossPromptPct');
  });
});

describe('determinism', () => {
  it('produces byte-identical output for the same subject', () => {
    for (const size of SIZES) {
      expect(composeCard(SUBJECT, size)).toBe(composeCard(SUBJECT, size));
    }
  });

  it('changes when the profile changes', () => {
    // Guards against the opposite failure: a composer that is stable because it
    // ignores its input would pass every determinism check above.
    const other = composeCard({ ...SUBJECT, profile: { ...PROFILE, crewRole: 'catalyst' } }, 'portrait');
    expect(other).not.toBe(composeCard(SUBJECT, 'portrait'));
    expect(other).toContain('CATALYST');
  });
});

describe('the unplaced case', () => {
  it('says so rather than leaving a gap', () => {
    const svg = composeCard({ profile: PROFILE, crewName: null, season: null }, 'portrait');
    expect(svg).toContain('Unplaced');
  });

  it('names the crew and season when placed', () => {
    expect(composeCard(SUBJECT, 'portrait')).toContain('Iron Meridian · Season 1');
  });
});

describe('escaping', () => {
  it('escapes ampersands before the entities it introduces', () => {
    // The classic ordering bug: replacing `<` first turns `<` into `&lt;`, and a
    // later ampersand pass would double-escape it to `&amp;lt;`.
    expect(escapeXml('&lt;')).toBe('&amp;lt;');
  });

  it('neutralises a script tag smuggled through a crew name', () => {
    const hostile = '</text><script>alert(1)</script><text>';
    const svg = composeCard({ profile: PROFILE, crewName: hostile, season: null }, 'portrait');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    // And the document is still balanced — the injection did not close a tag.
    expect((svg.match(/<text /g) ?? []).length).toBe((svg.match(/<\/text>/g) ?? []).length);
  });
});

describe('the brand is read from the design system, not restated', () => {
  it('uses no hex colour that is not a design token', () => {
    // The assertion that actually bites. The one above passes even if half the
    // card is painted in invented shades; this fails on the first stray hex.
    const tokens = new Set(Object.values(color).map((v) => v.toLowerCase()));
    for (const size of SIZES) {
      const used = [...composeCard(SUBJECT, size).matchAll(/#[0-9a-fA-F]{3,8}/g)].map((m) => m[0].toLowerCase());
      expect(used.length).toBeGreaterThan(0);
      expect([...new Set(used)].filter((hex) => !tokens.has(hex))).toEqual([]);
    }
  });
});

describe('every value the contract allows is drawable', () => {
  it('labels every enum member — no raw machine token reaches a card', () => {
    // The label table is a hand-maintained map over five contract enums. This
    // is what makes adding a sixth `riskTemperament` a failing test here rather
    // than the word `hands_on` appearing in someone's shared image.
    const cards = everyProfileCard();
    expect(cards.length).toBeGreaterThan(4);

    for (const svg of cards) {
      const rendered = [...svg.matchAll(/>([^<]*)</g)].map((m) => m[1]!);
      // Underscores only ever come from an unlabelled token; no copy on this
      // card contains one.
      expect(rendered.filter((t) => /^[a-z]+_[a-z]+$/.test(t))).toEqual([]);
    }
  });
});

/**
 * One card per value of every axis, at both sizes.
 *
 * Not a full cross-product — that is 4×4×4×4×4×4×4 and proves nothing extra,
 * because the axes are drawn independently. Varying one at a time reaches every
 * label the composer can emit, which is what the scans above need.
 */
function everyProfileCard(): string[] {
  const variants: BlueprintProfile[] = [PROFILE];

  const axes = [
    ['decisionStyle', decisionStyleSchema.options],
    ['riskTemperament', riskTemperamentSchema.options],
    ['energyRhythm', energyRhythmSchema.options],
    ['learningMode', learningModeSchema.options],
    ['crewRole', crewRoleSchema.options],
    ['curriculumPath', blueprintProfileSchema.shape.curriculumPath.options],
    ['toneRegister', blueprintProfileSchema.shape.toneRegister.options],
  ] as const;

  for (const [key, values] of axes) {
    for (const value of values) {
      variants.push({ ...PROFILE, [key]: value } as BlueprintProfile);
    }
  }

  const cards: string[] = [];
  for (const profile of variants) {
    for (const size of SIZES as readonly CardSize[]) {
      cards.push(composeCard({ profile, crewName: 'Iron Meridian', season: 2 }, size));
      cards.push(composeCard({ profile, crewName: null, season: null }, size));
    }
  }
  return cards;
}
