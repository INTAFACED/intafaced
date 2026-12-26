/** A field of something nobody has described yet: an error, a stored row, the body of an answer. */
export const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined;

/** What went wrong, in the words of whoever says so. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
