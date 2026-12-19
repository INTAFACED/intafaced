import type { Role, TypeRole } from '../../lit/contracts.js';

export type RoleMap = Record<Role, string>;
export type AppToken = readonly [name: string, value: string, note: string];
export type OlderTextStep = readonly [size: string, line: string, weight: string];
export type TypeSet = Record<TypeRole, { size: string; line: string; weight: string; tracking: string }>;
export type OlderText = Readonly<Record<string, OlderTextStep>>;

export interface ProductSet {
  readonly root: RoleMap;
  readonly frame: Partial<RoleMap>;
  readonly type: TypeSet;
  readonly olderText: OlderText;
  readonly dense: Partial<RoleMap>;
  readonly tiles: Partial<RoleMap>;
  readonly widths?: readonly {
    media: string;
    root?: Partial<RoleMap>;
    type?: TypeSet;
    olderText?: OlderText;
    parts?: readonly AppToken[];
    own?: readonly AppToken[];
  }[];
  readonly parts: readonly AppToken[];
  readonly own?: { prefix: string; tokens: readonly AppToken[]; solid?: readonly AppToken[] };
}

export const litRef = (role: string) => `var(--lit-${role})`;
export const appRef = (name: string) => `var(--app-${name})`;
export const mix = (a: string, pct: number, b: string) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
export const mixLab = (a: string, pct: number, b: string) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;

export function flatten(rgba: string, plane: string): string {
  const [r = 0, g = 0, b = 0, alpha = 1] = (rgba.match(/[\d.]+/g) ?? []).map(Number);
  const under = [1, 3, 5].map((i) => parseInt(plane.slice(i, i + 2), 16));
  return `#${[r, g, b]
    .map((c, i) =>
      Math.round(c * alpha + (under[i] ?? 0) * (1 - alpha))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}
