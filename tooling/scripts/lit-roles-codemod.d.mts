/** Types for lit-roles-codemod.mjs, which packages/ui's lit tests (TypeScript) import. */
/** The old names (kit-set.mjs OLD_NAMES), as a regular expression's source. */
export const OLD_NAMES: string;
/** The tests that name the old names on purpose; the codemod leaves them. */
export const GUARDS: string[];
export function blockVars(css: string, header: string): Record<string, string>;
export function renames(litCss: string, overridden: Set<string>): Record<string, string>;
export function overriddenRoles(texts: string[]): Set<string>;
export function transform(text: string, map: Record<string, string>): { text: string; changed: number; left: string[] };
export function repoRenames(): Record<string, string>;
