/** The names of whoever is signed in, joined to the service that keeps them. */
import { reloadVenueReads } from '../../../features/trade/venue/shared-read';
import { api, read, userId } from '../services';
import { derive, LOADING, perKey, type Answer } from '../store';
import { createNames, readNames, type NamesRecord } from './names';

const NAMES_MS = 60_000;
const key = (user: string) => `next-names:${user}`;

export const { names, call } = createNames({
  api: () => api.read(),
  userId,
  read: perKey((user) =>
    derive((get): Answer<NamesRecord> => {
      const now = get(read(key(user), (signal) => readNames(api.read(), signal), NAMES_MS));
      if (now.data) return { value: now.data, at: now.at, ...(now.failure ? { late: true } : {}) };
      return now.failure ? { missing: 'unread', why: 'Your names can’t be read right now.' } : LOADING;
    }),
  ),
  again: (user) => reloadVenueReads(key(user)),
});
