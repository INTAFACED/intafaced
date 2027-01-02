const BRAND = 'intafaced';

/** What only we call ourselves. A name made of nothing but these is ours; "Mary Support" is hers. */
const OURS = [
  'admin',
  'administrator',
  'bank',
  'billing',
  'care',
  'center',
  'centre',
  'compliance',
  'customer',
  'desk',
  'founder',
  'founders',
  'fraud',
  'help',
  'helpdesk',
  'moderator',
  'official',
  'operator',
  'payments',
  'payouts',
  'recovery',
  'root',
  'security',
  'service',
  'staff',
  'support',
  'system',
  'team',
  'verification',
  'verified',
  'wallet',
];

/** Letters of other alphabets, and digits, that read as a Latin letter. */
const READS_AS: Readonly<Record<string, string>> = {
  а: 'a',
  α: 'a',
  в: 'b',
  с: 'c',
  ԁ: 'd',
  е: 'e',
  ε: 'e',
  һ: 'h',
  і: 'i',
  ι: 'i',
  ı: 'i',
  ӏ: 'i',
  к: 'k',
  κ: 'k',
  м: 'm',
  о: 'o',
  ο: 'o',
  р: 'p',
  ρ: 'p',
  ѕ: 's',
  т: 't',
  τ: 't',
  у: 'y',
  υ: 'u',
  х: 'x',
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
  '|': 'i',
  '!': 'i',
};

function asRead(name: string): string {
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  // A capital I, a small l and a 1 look alike in most typefaces.
  return Array.from(plain, (c) => READS_AS[c] ?? c)
    .join('')
    .replace(/l/g, 'i')
    .replace(/[^\p{L}]/gu, '');
}

const ONLY_OURS = new RegExp(`^(?:${OURS.map(asRead).join('|')})+$`);

/** Would somebody who reads this name take its owner for INTAFACED? Everybody reads these names when they pay. */
export function readsAsOurs(name: string): boolean {
  const withoutNumber = name.trim().replace(/[\s_.#-]*\d{1,4}$/, '');
  return [name, withoutNumber].some((form) => {
    const read = asRead(form);
    return read.includes(BRAND) || ONLY_OURS.test(read);
  });
}
