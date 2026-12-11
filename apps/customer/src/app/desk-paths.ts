/** The desk's addresses (way-in.ts DESK_PATH, and /trade/perps, which forwards there). Imports nothing, so desk-early.ts runs first. */
export const DESK_PATHS: ReadonlySet<string> = new Set(['/trade/futures', '/trade/perps']);
