import { expect, it } from 'vitest';
import { readsAsOurs } from './our-names.js';

it('knows a name that reads as ours, however it is written', () => {
  const ours = [
    'admin',
    'Support',
    'support_team',
    'INTAFACED Support',
    'lNTAFACED',
    '1nt4faced',
    'Іntаfасеd',
    'i n t a f a c e d',
    'the_intafaced_bank',
  ];
  ours.push('helpdesk24', 'admin_2027', 'Sécurity', 'customer.care', 'Official Support', 'Ｓｕｐｐｏｒｔ', 'supp0rt', 'IN​TAFACED');
  for (const name of ours) expect(readsAsOurs(name), name).toBe(true);
});

it('leaves everybody else their own name', () => {
  const theirs = [
    'mary',
    'Mary Support',
    'trader_0a1b2c3d4e5f',
    'staff_1234567890abcdef1234',
    'founder_ab12',
    'f4711x3',
    'Bankole',
    'helpful_hannah',
  ];
  theirs.push('Corner Shop', 'Wallets & Bags', '宋江', 'Анна', '12345', 'rooted', 'systema_ivan', 'x');
  for (const name of theirs) expect(readsAsOurs(name), name).toBe(false);
});
