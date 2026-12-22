import { z } from 'zod';

/** The accounts that get the new front: user ids, separated by commas. Blank is nobody. */
export function parseNextFrontUserIds(raw: string): ReadonlySet<string> {
  const ids = raw
    .split(',')
    .map((one) => one.trim().toLowerCase())
    .filter((one) => one !== '');
  if (!ids.every((one) => z.string().guid().safeParse(one).success))
    throw new Error('IDENTITY_NEXT_FRONT_USER_IDS holds a value that is not a user id');
  return new Set(ids);
}
