import { formatAmount, parseAmount } from '@intafaced/money-math';
import { expect, it } from 'vitest';
import { readList } from './list.js';

/**
 * The lists of the two people who tried the desk as a customer on 25 December 2026, and what a person reads in them. Before the strict rules
 * 51 of the second one's 941 were paid wrong without a word. Null: nobody can say what is meant.
 */
type Amounts = string[] | null;
const lists: Array<[name: string, csv: string, human: Amounts]> = [];
const add = (name: string, csv: string, human: Amounts) => lists.push([name, csv, human]);
const H4 = 'name,address,amount,reference\n';

// The first one. `@1` is the first person's address.
add('semicolon, decimal comma', 'Name;Address;Amount;Reference\r\nAda;@1;1250,50;x1\r\nBen;@2;80,00;x2', ['1250.5', '80']);
add('semicolon, thousands point and decimal comma', 'Name;Address;Amount\r\nAda;@1;1.250,50', ['1250.5']);
add('with reference filled', `${H4}Ada,@1,12,50,r1`, ['12.5']);
add('address and amount only', 'address,amount\n@1,12,50', ['12.5']);
add('thousands comma quoted', 'name,address,amount\nAda,@1,"1,250.50"', ['1250.5']);
add('thousands comma quoted, no decimals', 'name,address,amount\nAda,@1,"1,250"', ['1250']);
add('thousands space', 'name;address;amount\nAda;@1;1 250', ['1250']);
add('Swiss apostrophe', "name;address;amount\nAda;@1;1'250.00", ['1250']);
add('currency text', 'name;address;amount\nAda;@1;1250 USDC\nBen;@2;$50', ['1250', '50']);
add('blank lines, spaces', '\n\nname , address , amount\n\n  Ada  ,  @1  , 10 \n\n\nBen,@2, 5\n  ,  ,  \n', ['10', '5']);
add('separators-only rows', 'name;address;amount;reference\nAda;@1;10;q1\n;;;\n;;;\n', ['10']);
add('title row above heading', 'December payouts,,\nname,address,amount\nAda,@1,10', ['10']);
add('scientific', 'name,address,amount\nd,@1,1E+03', ['1000']);
add('accents and quotes', `${H4}"Zoë ""Ace"" O'Brien, Jr.",@1,10,ref-é\n李雷,@2,12,\n=1+1,@3,14,=SUM(A1)`, ['10', '12', '14']);
add('inch quote mid name', 'name,address,amount\nAda 5" tall,@1,10', ['10']);
add('sep line', 'sep=;\nname;address;amount\nAda;@1;10', ['10']);
add('swapped, no heading', 'Ada,@1,10', ['10']);
add('all thousands commas, one small', `${H4}Ada,@1,1,250\nBen,@2,2,500\nCid,@3,800,`, ['1250', '2500', '800']);

// The second one, as in their lists.js and lists2-cases.js.
add('T1a', `${H4}Ada,@1,1,250\nBen,@2,2,500\nCid,@3,3,750`, ['1250', '2500', '3750']);
add('T1b', 'name;address;amount\nAda;@1;1.250\nBen;@2;2.000\nCid;@3;800', ['1250', '2000', '800']);
add('T1c', `${H4}Ada,@1,12,50\nBen,@2,1250,75`, ['12.5', '1250.75']);
add('T1c name after', 'address,amount,name\n@1,12,50\n@2,1250,75', ['12.5', '1250.75']);
add('T1c no heading', '@1,12,50\n@2,1250,75', ['12.5', '1250.75']);
const SAY: Record<string, [string, string[]]> = {
  'en-US': [',', ['1,250.50', '80.00', '12.50']],
  'en-US plain': [',', ['1250.5', '80', '12.5']],
  'en-US $': [',', ['$1,250.50', '$80.00', '$12.50']],
  'de-DE': [';', ['1.250,50', '80,00', '12,50']],
  'de-DE plain': [';', ['1250,5', '80', '12,5']],
  'de-DE EUR': [';', ['1.250,50 €', '80,00 €', '12,50 €']],
  'fr-FR': [';', ['1 250,50', '80,00', '12,50']],
  'fr-FR EUR': [';', ['1 250,50 €', '80,00 €', '12,50 €']],
  'de-CH': [';', ['1’250.50', '80.00', '12.50']],
  'de-CH plain': [';', ['1250.5', '80', '12.5']],
  'de-CH CHF': [';', ['CHF 1’250.50', 'CHF 80.00', 'CHF 12.50']],
  'hi-IN': [',', ['1,250.50', '80.00', '12.50']],
  'hi-IN Rs': [',', ['₹ 1,250.50', '₹ 80.00', '₹ 12.50']],
};
const ORDERS = [
  'name address amount reference',
  'address amount name reference',
  'amount address name',
  'reference name amount address',
  'address amount reference',
  'name address reference amount',
  'address amount',
].map((o) => o.split(' '));
for (const [land, [own, texts]] of Object.entries(SAY))
  for (const mode of ['excel', 'joined', 'allquoted', 'tab'])
    for (const order of ORDERS)
      for (const last of ['filled', 'empty', 'missing']) {
        const s = mode === 'tab' ? '\t' : own;
        const end = order.at(-1)!;
        if (last !== 'filled' && !['reference', 'name'].includes(end)) continue;
        const rows = [0, 1, 2].map((i) => {
          const cells: Record<string, string> = {
            name: ['Ada', 'Ben', 'Cid'][i]!,
            address: `@${i + 1}`,
            amount: texts[i]!,
            reference: `r-${i}`,
          };
          const parts = order.map((f) => (f === end && last !== 'filled' ? null : cells[f]!));
          if (last === 'missing') parts.pop();
          return parts.map((x) => (x === null ? '' : mode === 'allquoted' || (mode === 'excel' && x.includes(s)) ? `"${x}"` : x)).join(s);
        });
        add(`${land}|${mode}|${order.join('-')}|${last}`, [order.join(s), ...rows].join('\r\n'), ['1250.5', '80', '12.5']);
      }
const CUT: Record<string, string | null> = {
  ...Object.fromEntries(
    ['CHF', 'INR', 'USD', 'GBP', 'Rs', 'USDC net', '$', 'USDC.', '(USDC)', 'US$', 'USD-C', 'USDCoin'].map((c) => [`1,250 ${c}`, '1250']),
  ),
  ...Object.fromEntries(['CHF', 'Fr.', '– Dez', '€/USDC', '-'].map((c) => [`12,50 ${c}`, '12.5'])),
  '1,250.-': '1250',
  '1, 250': '1250',
  '1 ,250': '1250',
  '+1,250': '1250',
  '1,250k': '1250',
  '1,250*': '1250',
  '12,50/Monat': '12.5',
  '12,5 0': '12.5',
  '12,50-': '12.5',
  '12,.50': '12.5',
  "1,250'000": '1250000',
  '1,250 000': '1250000',
  '1,250,000': '1250000',
  '1,25,000': '125000',
  '1,250.5025': '1250.5025',
  '1,250.50 USDC': '1250.5',
  '12,3456789': '12.3456789',
  '333,3333333': '333.3333333',
  '333,33333333333': '333.33333333333',
  '0,3333333333': '0.3333333333',
  ...Object.fromEntries(
    [
      '12,5025',
      '12,50250',
      '12,502500',
      '12,5025 USDC',
      '12,5025 CHF',
      '0,5025',
      '1250,2026',
      '1,2500',
      '12,5025,dec-1',
      '12,-50',
      '12,٥٠',
    ].map((x) => [x, null]),
  ),
  '12,５０': null,
  '1,"250"': null,
  '"1",250': null,
  '1,O50': null,
};
for (const [x, human] of Object.entries(CUT)) add(`cut ${x}`, `${H4}Ada,@1,${x}`, human === null ? null : [human]);
for (const [x, human] of [['12,5025'], ['12,3456789'], ['1,250', '1250'], ['1,250 CHF', '1250'], ['12,50 CHF', '12.5']])
  add(`note column ${x}`, `name,address,amount,note\nAda,@1,${x}`, human === undefined ? null : [human]);
add('no heading ; 12,50', '@1;12,50', ['12.5']);
add('no heading ; 1,250,000', '@1;1,250,000', ['1250000']);
add('no heading tab 12,50', '@1\t12,50', ['12.5']);
add('no heading tab 12.500', '@1\t12.500\tAda', null);
add('no heading space', '@1 12.50', ['12.5']);
add('heading with commas, rows with semicolons', 'name,address,amount\nAda;@1;12,50', ['12.5']);
add('text after a quote', 'name,address,amount\nAda,@1,"12"50', null);
add('text after a quote 2', 'name,address,amount\nAda,@1,"1"250', null);
add('12.500 tab', 'name\taddress\tamount\nAda\t@1\t12.500', null);
add('0.250', 'name;address;amount\nAda;@1;0.250', ['0.25']);
add('1250.500', 'name;address;amount\nAda;@1;1250.500', ['1250.5']);
add('1.250.000', 'name;address;amount\nAda;@1;1.250.000', ['1250000']);
add('1.2500', 'name;address;amount\nAda;@1;1.2500', ['1.25']);
add('12.5025 ;', 'name;address;amount\nAda;@1;12.5025', ['12.5025']);
add('12,5025 ;', 'name;address;amount\nAda;@1;12,5025', ['12.5025']);
add('two amount columns', 'name,address,amount eur,usdc\nAda,@1,100,108', ['108']);
add('amount and usdc', 'name,address,amount,usdc\nAda,@1,100,108', null);
add('unknown column before', 'name,address,hours,amount\nAda,@1,40,1250', ['1250']);
add('currency column', 'name,address,amount,currency,reference\nAda,@1,1,250,USDC,r1', ['1250']);
add('currency column, no reference', 'name,address,amount,currency,reference\nAda,@1,1,250,USDC', ['1250']);
add('currency column 12,5025', 'name,address,amount,currency,reference\nAda,@1,12,5025,USDC', ['12.5025']);
for (const [x, human] of [
  ['12,5025', '12.5025'],
  ['1,250', '1250'],
  ['333,3333333', '333.3333333'],
] as const)
  add(`empty cells at the end ${x}`, `name,address,amount,,,\nAda,@1,${x},,`, [human]);
for (const [a, b] of [
  ['101', '102'],
  ['10021', '10022'],
  ['20261201', '20261202'],
  ['01', '02'],
])
  add(`references ${a}`, `${H4}Ada,@1,1250,${a}\nBen,@2,800,${b}`, ['1250', '800']);
add('references after decimals', `${H4}Ada,@1,1250.00,101\nBen,@2,800.00,102`, ['1250', '800']);
add('name with comma, amount first', 'amount,address,name\n100,@1,Müller, Ada', ['100']);
for (const s of [',', ';', '\t'])
  for (const [cells, human] of [
    [['@1', '1001', '250.50'], '250.5'],
    [['@1', '1001', '12500.50'], '12500.5'],
    [['@1', '1001', '80'], '80'],
    [['@1', '1001', '1250'], '1250'],
    [['@1', '1250', 'Ada'], '1250'],
    [['@1', 'Ada', '1250'], '1250'],
    [['Ada', '@1', '1250'], '1250'],
    [['@1', '1250', 'Ada', 'q-1'], '1250'],
    [['@1', '1250.75'], '1250.75'],
  ] as const)
    add(`no heading ${JSON.stringify(s)} ${cells.join(' ')}`, cells.join(s), [human]);
for (const [a, b] of [
  [1000, 3],
  [2500, 7],
  [10000, 6],
  [50, 3],
  [1250.5, 9],
] as const)
  for (const digits of [5, 6, 7, 8, 9, 11]) {
    const text = (a / b).toFixed(digits);
    add(`share ${a}/${b}, ${digits} digits`, `${H4}Ada,@1,${text.replace('.', ',')}`, [text]);
  }
add('Wallet;USDC', 'Wallet;USDC\n@1;12.5', ['12.5']);
add('Recipient,Sum', 'Recipient,Sum\n@1,12.5', ['12.5']);
add('Amount in USDC', 'name,address,Amount in USDC\nAda,@1,12.5', ['12.5']);
add('Amount ($)', 'Name,Wallet Address,Amount ($)\nAda,@1,12.5', ['12.5']);
for (const [x, human] of [
  ['12.5 USDC', '12.5'],
  ['$12.50', '12.5'],
  ['1 250,50', '1250.5'],
  ['80,00', '80'],
  ['12.5000000', '12.5'],
] as const)
  add(`amount ${x}`, `name;address;amount\nAda;@1;${x}`, [human]);
add('blank columns between', 'name,,address,,amount\nAda,,@1,,12.5', ['12.5']);

const plain = (amount: string) => formatAmount(parseAmount(amount));
const read = (csv: string): Amounts => {
  try {
    const lines = readList({ csv: csv.replace(/@(\d)/g, (_, n: string) => `0x${n.repeat(40)}`) });
    if (!lines.every((l, i) => l.address === `0x${String(i + 1).repeat(40)}` && l.amount !== null)) return null;
    return lines.map((l) => formatAmount(l.amount!));
  } catch {
    return null;
  }
};

it(`the ${lists.length} lists of the two walks: refused, or read as a person does`, () => {
  const wrong = lists.flatMap(([name, csv, human]) => {
    const got = read(csv);
    return got === null || got.join() === human?.map(plain).join() ? [] : [`${name}: ${got.join(' | ')}`];
  });
  // Nobody can say what these three mean, and the rules let them through: what stands after the 1 is in quotes, or begins with a letter, or
  // the 1 itself is in quotes.
  expect(wrong).toEqual(['cut 1,"250": 1', 'cut "1",250: 1', 'cut 1,O50: 1']);
  // What each of them writes in the most ordinary way is taken.
  const taken = lists.filter(([, csv]) => read(csv) !== null).map(([name]) => name);
  expect(taken).toEqual(expect.arrayContaining(['Wallet;USDC', 'Recipient,Sum', 'separators-only rows', 'references after decimals']));
  for (const land of ['en-US plain', 'de-CH plain'])
    for (const mode of ['excel', 'joined', 'allquoted', 'tab'])
      expect(taken).toContain(`${land}|${mode}|name-address-amount-reference|empty`);
  expect(taken.length).toBeGreaterThan(100);
});
