import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { isNobodys, pretendsToBeUs } from './pretends.js';

it.each([
  'INTAFACED',
  'Intafaced Official',
  'I N T A F A C E D',
  'lntafaced',
  '1ntafac3d',
  'ΙΝΤΑFACED',
  'іntаfасеd support',
  'İntafáced',
  'Intafacd',
  'Hyperliquid Support',
  'hyper-liquid',
  'Hyperliqvid',
  'HyperIiquid',
  'HYPERLlQUlD vault',
  'Нуреrliquid',
  'ｈｙｐｅｒｌｉｑｕｉｄ',
  'Hyperliguid',
  'ɪɴᴛᴀꜰᴀᴄᴇᴅ',
  'INTAFΛCΞD',
  'ΙΝΤΔFΔCΣD',
  'ʜʏᴘᴇʀʟɪQᴜɪᴅ',
  'Official exchange support',
  'Exchange 0fficial',
  'Customer support',
])('a member would take %s for us or for the exchange', (name) => expect(pretendsToBeUs(name)).toBe(true));

it.each([
  "Nino's group",
  'Night Shift',
  'Équipe de nuit',
  'Interface traders',
  'Hyper growth',
  'Liquid gold',
  'Ночная смена',
  '夜のグループ',
  'Face to face 24/7',
  'Hyperion liquidity',
  '(VIP)',
  'VIP (Official)',
  'Support and resistance',
  'Ομάδα Λάμδα',
  'Ελλάδα Ξένια',
])('%s is a name of their own', (name) => expect(pretendsToBeUs(name)).toBe(false));

it.each([
  `0x${'0'.repeat(40)}`,
  '0x000000000000000000000000000000000000dEaD',
  '0x0000000000000000000000000000000000000001',
  '0x2222222222222222222222222222222222222222',
  '0x2000000000000000000000000000000000000007',
  '0xFFfFfFffFFfffFFfFFfFFFFFffFFFffffFfFFFfF',
  '0xdeaddeaddeaddeaddeaddeaddeaddeaddeaddead',
  '0xdead000000000000000042069420694206942069',
])('nobody holds the key of %s', (address) => expect(isNobodys(address)).toBe(true));

it('an address that a key gives is never taken for one of those', () => {
  for (let k = 0; k < 20_000; k++) expect(isNobodys(`0x${randomBytes(20).toString('hex')}`)).toBe(false);
  expect(isNobodys('0x00000000000c2e074ec69a0dfb2997ba6c7d2e1e')).toBe(false);
});
