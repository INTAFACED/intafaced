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

function attr(svg: string, name: string): string | null {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(svg)?.[1] ?? null;
}

describe('§7.2 — pixel-perfect at the share sizes', () => {
  it('sets a viewBox that matches the pixel attributes on both sizes', () => {
    for (const size of SIZES) {
      const { width, height } = CARD_DIMENSIONS[size];
      expect(attr(composeCard(SUBJECT, size), 'viewBox')).toBe(`0 0 ${width} ${height}`);
    }
  });

  it('draws every element inside the canvas', () => {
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
      expect((svg.match(/<text /g) ?? []).length).toBe((svg.match(/<\/text>/g) ?? []).length);
      expect((svg.match(/<defs>/g) ?? []).length).toBe((svg.match(/<\/defs>/g) ?? []).length);
    }
  });
});

describe('§7.2 — the copy-scan, on the rendered output', () => {
  const patterns = FORBIDDEN.map(({ pattern }) => new RegExp(pattern.source, pattern.flags.replace('g', '')));

  it('extracted a real vocabulary to scan for', () => {
    expect(patterns.length).toBeGreaterThan(5);
  });

  it('renders no forbidden name, for any profile the contract allows', () => {
    for (const svg of everyProfileCard()) {
      for (const pattern of patterns) {
        expect(new RegExp(pattern.source, pattern.flags).test(svg)).toBe(false);
      }
    }
  });
});

describe('the card carries no personal data', () => {
  it('contains no user id, no blueprint id, and no timestamp', () => {
    for (const size of SIZES) {
      const svg = composeCard(SUBJECT, size);
      expect(svg).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      expect(svg).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    }
  });

  it('takes no free-text input at all — the subject type is closed', () => {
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
    expect(escapeXml('&lt;')).toBe('&amp;lt;');
  });

  it('neutralises a script tag smuggled through a crew name', () => {
    const hostile = '</text><script>alert(1)</script><text>';
    const svg = composeCard({ profile: PROFILE, crewName: hostile, season: null }, 'portrait');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
    expect((svg.match(/<text /g) ?? []).length).toBe((svg.match(/<\/text>/g) ?? []).length);
  });
});

describe('the brand is read from the design system, not restated', () => {
  it('uses no hex colour that is not a design token', () => {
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
    const cards = everyProfileCard();
    expect(cards.length).toBeGreaterThan(4);

    for (const svg of cards) {
      const rendered = [...svg.matchAll(/>([^<]*)</g)].map((m) => m[1]!);
      expect(rendered.filter((t) => /^[a-z]+_[a-z]+$/.test(t))).toEqual([]);
    }
  });
});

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
