/** A field of something nobody has described yet: an error, a stored row, the body of an answer. */
export const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined;

const ADDRESS = /\b(?!file:)([a-z][a-z0-9+.-]*:\/\/)([^\s<>"'`)\]]+)/gi;
/** Whatever stands behind the host of an address, or before it, can be the key to what is there. So a text names the host alone. */
export const hostOnly = (text: string): string =>
  text.replace(ADDRESS, (_, scheme: string, rest: string) => {
    const [all = ''] = rest.split(/[/?#]/);
    return `${scheme}${all.slice(all.lastIndexOf('@') + 1)}`;
  });
/** What went wrong, in the words of whoever says so. Of an address only the host: libraries put the whole one into their errors. */
export const messageOf = (error: unknown): string => hostOnly(error instanceof Error ? error.message : String(error));
