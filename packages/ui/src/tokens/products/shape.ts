import type { Role, TypeRole } from '../../lit/contracts.js';

export type RoleMap = Record<Role, string>;
export type AppToken = readonly [name: string, value: string, note: string];
export type OlderTextStep = readonly [size: string, line: string, weight: string];

export interface ProductSet {
  readonly root: RoleMap;
  readonly frame: Partial<RoleMap>;
  readonly workspace?: Partial<RoleMap>;
  readonly type: Record<TypeRole, { size: string; line: string; weight: string; tracking: string }>;
  readonly olderText: Readonly<Record<string, OlderTextStep>>;
  readonly dense: Partial<RoleMap>;
  readonly tiles: Partial<RoleMap>;
  readonly widths?: readonly { media: string; root?: Partial<RoleMap>; parts?: readonly AppToken[] }[];
  readonly parts: readonly AppToken[];
  readonly command?: readonly AppToken[];
  readonly own?: { prefix: string; tokens: readonly AppToken[] };
}

export const litRef = (role: string) => `var(--lit-${role})`;
export const appRef = (name: string) => `var(--app-${name})`;
export const mix = (a: string, pct: number, b: string) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
export const mixLab = (a: string, pct: number, b: string) => `color-mix(in oklab, ${a} ${pct}%, ${b})`;
