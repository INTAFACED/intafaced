import { expect, it } from 'vitest';
import { groupName, tidyName } from './schemas.js';

// Catches: a leader who can't use the name their members know them by, and one that hides what it says.
it.each([
  "Nino's group",
  'Nino’s group',
  'Équipe d’Éloïse',
  'Σύγχρονοι έμποροι',
  'مجموعة الليل',
  'रात की पाली',
  '夜班交易',
  'Phở & Friends',
  'Night Shift 🚀',
  '👨‍👩‍👧 family',
  '7th floor (London)',
])('%s is a name', (name) => expect(groupName.parse(tidyName(name))).toBe(name));

it('what a hand types twice or leaves at the ends does not count', () => {
  expect(tidyName('  Night \t shift ')).toBe('Night shift');
  expect(tidyName('E\u0301quipe')).toBe('Équipe');
});

it.each(['', '   ', '=1+1', '@everyone', '<b>', 'a\u202eb', 'a\u200bb', 'a\u200db', 'x'.repeat(61)])('%j is none', (name) =>
  expect(groupName.safeParse(name).success).toBe(false),
);
