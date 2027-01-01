/** A fill notice is historical unless a matching position confirms the size now. */
export const sizeAfterFill = (size: string | null): string => (size === null ? 'Position closed.' : `Open after fill: ${size}.`);
