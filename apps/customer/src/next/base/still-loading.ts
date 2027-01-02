/**
 * `Activity.coming` names every list that isn't here: one that is being read ends with these words, and one that couldn't be read says so. Only the
 * first is worth waiting for.
 */
export const stillLoading = (list: string): boolean => /still loading$/.test(list);
/**
 * The words of `lagging` in `live/money/rooms.ts`: the reader of a network is behind its chain. What it lists is right, and newer moves are missing. That
 * can take hours, so unlike the rest of what is loading nobody waits for it.
 */
export const isBehind = (list: string): boolean => /^Your wallet transfers on .+ are still loading$/.test(list);
