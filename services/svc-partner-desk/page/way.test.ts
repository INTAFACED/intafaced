import { expect, it } from 'vitest';
import { notTraded } from './way.js';

// Catches: a leader who reads "1 more is ready" of a member who has bought and sold since the day was closed by hand (#19316).
it.each([
  ['one is left', 1, 6, 5, '1 had not traded by the last close.'],
  ['several are left', 2, 6, 2, '4 had not traded by the last close.'],
  ['nobody traded on a closed day', 1, 1, 0, '1 had not traded by the last close.'],
  ['no day is closed yet', 0, 5, 0, 'Counted when the day closes.'],
  ['everybody trades', 1, 5, 5, 'Counted when the day closes.'],
])('%s: it says what was so at the last close, and calls nobody ready', (_when, closedDays, feeSigned, trading, words) => {
  expect(notTraded(closedDays, { feeSigned, trading })).toBe(words);
});
