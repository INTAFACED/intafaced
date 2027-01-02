/** A field of something nobody has described yet: an error, a stored row, the body of an answer. */
export const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined;

/** The scheme has a limit: without one, a long text with many dots takes minutes, and a text can be somebody else's. */
const ADDRESS = /([a-z][a-z0-9+.-]{0,30}):\/\/([^\s<>"`]+)/gi;
const HOST = /^(?:\[[\da-f:.]+\]|[\w.-]+)(?::\d+(?!\w))?/i;
/** Whatever stands behind the host of an address, or before it, can be the key to what is there. So a text names the host alone. */
export const hostOnly = (text: string): string =>
  text.replace(ADDRESS, (whole, scheme: string, rest: string) => {
    if (scheme.toLowerCase() === 'file') return whole;
    const [all = ''] = rest.split(/[/?#]/);
    return `${scheme}://${HOST.exec(all.slice(all.lastIndexOf('@') + 1))?.[0] ?? ''}`;
  });
/** What went wrong, in the words of whoever says so. Of an address only the host: libraries put the whole one into their errors. */
export const messageOf = (error: unknown): string => hostOnly(error instanceof Error ? error.message : String(error));
