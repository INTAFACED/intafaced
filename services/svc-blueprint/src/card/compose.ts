import type { BlueprintProfile, CardSize } from '@intafaced/contracts';
import { CARD_DIMENSIONS } from '@intafaced/contracts/blueprint';
import { color, font } from '@intafaced/ui/tokens';
import { assertZeroPiiSurface } from '../attestations/zero-pii.js';

export interface CardSubject {
  readonly profile: BlueprintProfile;
  readonly crewName: string | null;
  readonly season: number | null;
}

/**
 * Human-readable labels for the enum values.
 *
 * The engine returns machine tokens (`hands_on`); a card is read by a person.
 * Kept here rather than in an i18n catalogue on purpose: this is the ONE
 * artifact whose text is baked into an image at compose time, so it cannot be
 * re-rendered per viewer the way a page can. Localising it is a real feature
 * (`infra.i18n`), not a `t()` call — the layout has to survive longer strings —
 * and pretending otherwise by wiring a lookup that only ever returns English
 * would make the card *look* localised in the code and never be.
 */
const AXIS_LABELS: Readonly<Record<string, string>> = {
  analytical: 'Analytical',
  intuitive: 'Intuitive',
  collaborative: 'Collaborative',
  decisive: 'Decisive',

  guarded: 'Guarded',
  measured: 'Measured',
  assertive: 'Assertive',
  bold: 'Bold',

  dawn: 'Dawn',
  steady: 'Steady',
  surge: 'Surge',
  nocturnal: 'Nocturnal',

  visual: 'Visual',
  narrative: 'Narrative',
  hands_on: 'Hands-on',
  systematic: 'Systematic',

  anchor: 'Anchor',
  scout: 'Scout',
  builder: 'Builder',
  catalyst: 'Catalyst',

  foundations: 'Foundations',
  markets: 'Markets',
  sovereign: 'Sovereign',

  direct: 'Direct',
  warm: 'Warm',
  socratic: 'Socratic',
  terse: 'Terse',
};

function label(token: string): string {
  return AXIS_LABELS[token] ?? token;
}

export function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

const PALETTE = {
  base: color.base,
  surface: color.surface,
  raised: color.surfaceRaised,
  accent: color.accent,
  accentBright: color.accentBright,
  glow: color.accentGlow,
  border: color.borderStrong,
  text: color.text,
  muted: color.textMuted,
  onAccent: color.textOnAccent,
} as const;

const FONT_DISPLAY = font.display;
const FONT_BODY = font.body;

function axisRows(profile: BlueprintProfile): ReadonlyArray<{ label: string; value: string }> {
  return [
    { label: 'Decision', value: label(profile.decisionStyle) },
    { label: 'Risk', value: label(profile.riskTemperament) },
    { label: 'Rhythm', value: label(profile.energyRhythm) },
    { label: 'Learning', value: label(profile.learningMode) },
    { label: 'Path', value: label(profile.curriculumPath) },
  ];
}

function defs(width: number, height: number): string {
  return [
    '<defs>',
    `<radialGradient id="ifc-glow" cx="50%" cy="0%" r="85%">`,
    `<stop offset="0%" stop-color="${PALETTE.accent}" stop-opacity="0.28"/>`,
    `<stop offset="60%" stop-color="${PALETTE.accent}" stop-opacity="0.05"/>`,
    `<stop offset="100%" stop-color="${PALETTE.base}" stop-opacity="0"/>`,
    '</radialGradient>',
    `<linearGradient id="ifc-rule" x1="0" y1="0" x2="1" y2="0">`,
    `<stop offset="0%" stop-color="${PALETTE.accent}"/>`,
    `<stop offset="100%" stop-color="${PALETTE.accent}" stop-opacity="0"/>`,
    '</linearGradient>',
    '<pattern id="ifc-grid" width="60" height="60" patternUnits="userSpaceOnUse">',
    `<path d="M60 0H0V60" fill="none" stroke="${PALETTE.border}" stroke-width="1"/>`,
    '</pattern>',
    '</defs>',
    `<rect width="${width}" height="${height}" fill="${PALETTE.base}"/>`,
    `<rect width="${width}" height="${height}" fill="url(#ifc-grid)"/>`,
    `<rect width="${width}" height="${height}" fill="url(#ifc-glow)"/>`,
  ].join('');
}

function text(
  content: string,
  attrs: { x: number; y: number; size: number; fill: string; family?: string; weight?: number; spacing?: number; anchor?: string },
): string {
  const parts = [
    `x="${attrs.x}"`,
    `y="${attrs.y}"`,
    `font-family="${escapeXml(attrs.family ?? FONT_BODY)}"`,
    `font-size="${attrs.size}"`,
    `fill="${attrs.fill}"`,
  ];
  if (attrs.weight !== undefined) parts.push(`font-weight="${attrs.weight}"`);
  if (attrs.spacing !== undefined) parts.push(`letter-spacing="${attrs.spacing}"`);
  if (attrs.anchor !== undefined) parts.push(`text-anchor="${attrs.anchor}"`);
  return `<text ${parts.join(' ')}>${escapeXml(content)}</text>`;
}

function crewLine(subject: CardSubject): string {
  if (!subject.crewName) return 'Unplaced';
  return subject.season === null ? subject.crewName : `${subject.crewName} · Season ${subject.season}`;
}

function portrait(subject: CardSubject): string {
  const { width, height } = CARD_DIMENSIONS.portrait;
  const margin = 90;
  const rows = axisRows(subject.profile);

  const axes = rows
    .map((row, index) => {
      const y = 700 + index * 108;
      return [
        `<rect x="${margin}" y="${y - 52}" width="${width - margin * 2}" height="84" rx="14" fill="${PALETTE.raised}" stroke="${PALETTE.border}"/>`,
        text(row.label.toUpperCase(), { x: margin + 32, y, size: 26, fill: PALETTE.muted, weight: 600, spacing: 3 }),
        text(row.value, {
          x: width - margin - 32,
          y,
          size: 38,
          fill: PALETTE.text,
          family: FONT_DISPLAY,
          weight: 700,
          anchor: 'end',
        }),
      ].join('');
    })
    .join('');

  return [
    defs(width, height),

    text('IDENTITY BLUEPRINT', { x: margin, y: 150, size: 30, fill: PALETTE.accent, weight: 700, spacing: 10 }),
    `<rect x="${margin}" y="182" width="${width - margin * 2}" height="3" fill="url(#ifc-rule)"/>`,

    text(label(subject.profile.crewRole).toUpperCase(), {
      x: margin,
      y: 400,
      size: 168,
      fill: PALETTE.text,
      family: FONT_DISPLAY,
      weight: 800,
      spacing: -2,
    }),
    text(crewLine(subject), { x: margin, y: 470, size: 38, fill: PALETTE.accentBright, weight: 600 }),

    `<rect x="${margin}" y="530" width="330" height="66" rx="33" fill="${PALETTE.glow}" stroke="${PALETTE.accent}"/>`,
    text(`${label(subject.profile.toneRegister)} voice`, { x: margin + 40, y: 574, size: 32, fill: PALETTE.accentBright, weight: 600 }),

    axes,

    `<rect x="${margin}" y="${height - 190}" width="${width - margin * 2}" height="1" fill="${PALETTE.border}"/>`,
    text('INTAFACED', { x: margin, y: height - 120, size: 46, fill: PALETTE.text, family: FONT_DISPLAY, weight: 800, spacing: 8 }),
    text('Sovereign Intelligence', { x: margin, y: height - 72, size: 28, fill: PALETTE.muted }),
    text('Built by the Neural Engine', {
      x: width - margin,
      y: height - 72,
      size: 26,
      fill: PALETTE.muted,
      anchor: 'end',
    }),
  ].join('');
}

function landscape(subject: CardSubject): string {
  const { width, height } = CARD_DIMENSIONS.landscape;
  const margin = 70;
  const rows = axisRows(subject.profile);

  const axes = rows
    .map((row, index) => {
      const columnX = index < 3 ? margin : width / 2 + 20;
      const y = 330 + (index % 3) * 78;
      return [
        text(row.label.toUpperCase(), { x: columnX, y, size: 20, fill: PALETTE.muted, weight: 600, spacing: 2 }),
        text(row.value, { x: columnX, y: y + 34, size: 32, fill: PALETTE.text, family: FONT_DISPLAY, weight: 700 }),
      ].join('');
    })
    .join('');

  return [
    defs(width, height),

    text('IDENTITY BLUEPRINT', { x: margin, y: 100, size: 24, fill: PALETTE.accent, weight: 700, spacing: 8 }),
    `<rect x="${margin}" y="126" width="${width - margin * 2}" height="3" fill="url(#ifc-rule)"/>`,

    text(label(subject.profile.crewRole).toUpperCase(), {
      x: margin,
      y: 236,
      size: 96,
      fill: PALETTE.text,
      family: FONT_DISPLAY,
      weight: 800,
      spacing: -1,
    }),
    text(crewLine(subject), { x: margin, y: 282, size: 28, fill: PALETTE.accentBright, weight: 600 }),

    axes,

    `<rect x="${margin}" y="${height - 92}" width="${width - margin * 2}" height="1" fill="${PALETTE.border}"/>`,
    text('INTAFACED', { x: margin, y: height - 40, size: 34, fill: PALETTE.text, family: FONT_DISPLAY, weight: 800, spacing: 6 }),
    text('Sovereign Intelligence', { x: width - margin, y: height - 40, size: 22, fill: PALETTE.muted, anchor: 'end' }),
  ].join('');
}

export function composeCard(subject: CardSubject, size: CardSize): string {
  assertZeroPiiSurface('card.subject', subject);
  const { width, height } = CARD_DIMENSIONS[size];
  const body = size === 'portrait' ? portrait(subject) : landscape(subject);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}" role="img" aria-label="Identity Blueprint card">` +
    body +
    '</svg>'
  );
}
