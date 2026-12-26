import { fieldOf, hexOf } from '@intafaced/feature-kit';

/** A field of a question that came in as JSON, as text; nothing when it is not there. */
export const textIn = (value: unknown, name: string): string | undefined => {
  const found = fieldOf(value, name);
  return found === undefined || found === null ? undefined : String(found);
};
export const hexIn = (value: unknown, name: string): `0x${string}` | undefined => {
  const found = textIn(value, name);
  return found === undefined ? undefined : hexOf(found);
};
