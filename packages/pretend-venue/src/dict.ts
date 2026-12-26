/** What came in as JSON, or goes out as it. */
export type Dict = Record<string, unknown>;
export const isDict = (value: unknown): value is Dict => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Something inside of it, as such an object; an empty one when it is none. */
export const dictOf = (value: unknown): Dict => (isDict(value) ? value : {});
