export const DESK_PATHS: ReadonlySet<string> = new Set(['/trade/futures', '/trade/perps']);

/** The app's front door. It draws no page of its own: a visitor is sent on to the desk, a signed-in person to Home. */
export const ARRIVAL_PATHS: ReadonlySet<string> = new Set(['/', '/register']);
