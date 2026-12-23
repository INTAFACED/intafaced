// @vitest-environment node
import { expect, test } from 'vitest';
import { readPasted } from './address';

const ADDRESS = `0x${'Ab12'.repeat(10)}`;
const KEY = '4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318';
const WORDS = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
/** The same twelve times: only how many there are and how they are set apart counts. */
const twelve = (word: string, between: string) => Array.from({ length: 12 }, () => word).join(between);
const wordsFor = (text: string) => (readPasted(text) as { words: string }).words;

test.each([
  ADDRESS,
  `  ${ADDRESS}\n`,
  `https://example.org/address/${ADDRESS}`,
  `https://example.org/#/en/${ADDRESS}/open-positions?sort=size`,
  `https://example.org/?user=${ADDRESS}&utm_source=a&utm_medium=social&utm_campaign=walk_away&utm_content=one-two-three-four`,
])('a public address is found alone or in one link: %s', (text) => {
  expect(readPasted(text)).toEqual({ address: ADDRESS.toLowerCase() });
});

// What it says is all that leaves: never a part of the secret, and never an address that stands beside it.
test.each([
  ['a private key', KEY],
  ['one with 0x', `0x${KEY}`],
  ['one in capitals', KEY.toUpperCase()],
  ['one in a file with the address', `address: ${ADDRESS}\nprivate key: ${KEY}`],
  ['one in a link', `https://example.org/?key=${KEY}`],
  ['one in a link with the address', `https://example.org/${ADDRESS}?key=${KEY}`],
  // the review's own case: the first line alone looks like an address
  ...['\n', ' ', '-', '_', ':', ',', '|', '\u3000', '\u200b', '", "', ' + '].map((cut) => [
    `one cut after 40 digits by ${JSON.stringify(cut)}`,
    `0x${KEY.slice(0, 40)}${cut}${KEY.slice(40)}`,
  ]),
  ['one cut in a link', `https://example.org/0x${KEY.slice(0, 40)}%0A${KEY.slice(40)}`],
  ['one cut into eights', KEY.match(/.{8}/g)!.join('\n')],
  ['one of another chain', '5Kz9'.repeat(13).slice(0, 51)],
  ['one in base64', `${'q7+/'.repeat(10)}Zg8=`],
  ['an extended one, 111 long', `xprv${'9sZ2'.repeat(27)}`.slice(0, 111)],
  ['twelve secret words', WORDS],
  ['twenty-four, set apart by commas', `${WORDS}, ${WORDS}`.replaceAll(' ', ', ')],
  ['secret words over several lines', WORDS.replaceAll(' ', '\n')],
  ['numbered secret words', WORDS.split(' ').map((word, i) => `${i + 1}. ${word}`).join('\n')], // prettier-ignore
  ['numbers and no space between', WORDS.split(' ').map((word, i) => `${i + 1}${word}`).join('')], // prettier-ignore
  ['secret words with the address', `${ADDRESS}\n${WORDS}`],
  ['Japanese ones', twelve('あいこくしん', '\u3000')],
  ['Chinese ones', twelve('的', ' ')],
  ['Chinese ones without a space', twelve('的', '')],
  ['Korean ones', twelve('가격', ', ')],
  ['Spanish ones, accents apart', twelve('ábaco'.normalize('NFD'), ' ')],
])('%s goes no further, and is never said back', (_, text) => {
  const read = readPasted(text!);
  expect(read).toMatchObject({ secret: true });
  expect(JSON.stringify(read).toLowerCase()).not.toContain(KEY.slice(0, 8));
  expect(JSON.stringify(read)).not.toMatch(/sausage|ab12|5Kz9|q7\+|9sZ2|あい|的|가격|baco/i);
});

test('anything else says what is wrong with it', () => {
  expect(wordsFor(ADDRESS.slice(0, 41))).toContain('this has 41');
  expect(wordsFor(`${ADDRESS.slice(0, 41)}g`)).toContain('One character');
  expect(wordsFor('vitalik.eth')).toContain('look up names');
  for (const text of ['hello', `mine is ${ADDRESS}, look`, `https://example.org/${ADDRESS}/${ADDRESS}`]) {
    expect(readPasted(text)).toMatchObject({ secret: false });
    expect(wordsFor(text)).toContain('Paste it alone');
  }
});
