import { parseAmount } from '@intafaced/money-math';
import { allSavingsPlaces } from '@intafaced/savings-pool';
import { describe, expect, it } from 'vitest';
import { ON_THE_NETWORK, TOKEN } from '../chain/network.js';
import { deskPlace } from '../chain/place.js';
import { checkList, clean, HEADINGS, readList, sameThing, type Known } from './list.js';

const A = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const FIRM = `0x${'f1'.repeat(20)}` as const;
const DESK = `0x${'de'.repeat(20)}` as const;
const known = (change: Partial<Known> = {}): Known => ({
  firmWallet: FIRM,
  token: TOKEN,
  contract: DESK,
  maxPeople: 5,
  maxPerPerson: parseAmount('1000'),
  maxPerPayout: parseAmount('2500'),
  blocked: new Set(),
  contracts: new Set(),
  takenReferences: new Map(),
  earlier: new Map(),
  paidForThis: new Map(),
  lately: new Map(),
  open: new Map(),
  alone: null,
  sameListAs: () => null,
  ...change,
});
const check = (csv: string, change?: Partial<Known>) => checkList(readList({ csv }), known(change));
const codes = (csv: string, change?: Partial<Known>) => check(csv, change).problems.map((p) => `${p.line ?? 'list'} ${p.code}`);
const reads = (csv: string) => readList({ csv }).map((l) => [l.address, l.amount, l.name, l.reference]);

describe('reading a file', () => {
  it('takes commas, semicolons and tabs, quotes, any column order, a byte order mark and Windows line ends', () => {
    const want = [[A.toLowerCase(), parseAmount('12.5'), 'Smith, "Jo"', 'r1']];
    expect(reads(`\ufeffName,Reference,Wallet,Amount (USDC)\r\n"Smith, ""Jo""",r1,${A},12.5\r\n\r\n`)).toEqual(want);
    expect(reads(`address;amount;name;reference\n${A};12.5;"Smith, ""Jo""";r1`)).toEqual(want);
    expect(reads(`address\tamount\tname\tid\n${A}\t12.5\t"Smith, ""Jo"""\tr1\n`)).toEqual(want);
  });
  it.each([
    'Name;Wallet-Adresse;Referenz;Betrag (USDC)',
    'Nom;Adresse;Référence;Montant en USDC',
    'NOMBRE;Dirección;Número;Importe',
    'Nome;Indirizzo;Riferimento;Importo',
    'Nome;Endereço;Referência;Valor',
    'Naam;Adres;Kenmerk;Bedrag',
    'Nama;Alamat Dompet;Nomor;Jumlah USDC',
    'Имя;Адрес;Номер;Сумма',
    '姓名;钱包地址;编号;金额',
    '名前;アドレス;番号;金額',
    '이름;지갑 주소;번호;금액',
    // As some programs write accents: the letter and its sign apart.
    'Nom;Adresse;Référence;Montant'.normalize('NFD'),
  ])('knows the columns in other languages: %s', (heading) => {
    expect(reads(`${heading}\nZoë;${A};r1;12.5`)).toEqual([[A.toLowerCase(), parseAmount('12.5'), 'Zoë', 'r1']]);
  });
  it('no word names two columns', () => {
    const words = Object.values(HEADINGS).flatMap((all) => [...all]);
    expect(words.filter((w, i) => words.indexOf(w) !== i)).toEqual([]);
    expect(words).not.toContain('');
  });
  it('a column that can be two things, or that is not in USDC, is not taken for either', () => {
    for (const row of ['Konto;Betrag', 'Empfänger;Betrag', 'Adresse;Betrag EUR', 'Adresse;Betrag (EUR)'])
      expect(() => readList({ csv: `${row}\n${A};1` }), row).toThrow('The first row must name the columns "address" and "amount"');
    expect(() => readList({ csv: `Adresse;Wallet;Betrag\nBali;${A};1` })).toThrow(
      'Two columns could be the address: "adresse" and "wallet".',
    );
  });
  it('a list without a heading is refused, whatever the order, with a row to copy', () => {
    for (const s of [',', ';', '\t'])
      for (const row of [
        [A, '1001', '250.50'],
        [A, '250.50'],
        ['Ada', A, '250.50'],
      ])
        expect(() => readList({ csv: row.join(s) })).toThrow(
          `The first row has to name the columns, so that no other number is taken for the amount. Put such a row above your list. For example: ${['name', 'address', 'reference', 'amount'].join(s)}`,
        );
  });
  it.each([
    ['', 'empty'],
    ['name,sum total\nBo,1', 'name the columns'],
    [`address,amount\n`, 'no people'],
    [`address,amount,usdc\n${A},1,2`, 'Two columns'],
    [`address,amount\n${A},"1`, 'never closed'],
  ])('refuses a file nobody could read safely: %j', (csv, why) => {
    expect(() => readList({ csv })).toThrow(new RegExp(why));
  });
  it('behind a whole amount in a list with commas stands nothing, a letter or quotes, or the list is refused and shows the row', () => {
    for (const next of [
      '250',
      '50',
      '5025',
      '3333333',
      '20261225',
      '000',
      ' 250',
      '250 CHF',
      '250 000',
      '250.50',
      '-50',
      '.50',
      '(x)',
      '\u00ad5',
      '٥٠',
      '５０',
      '3rd',
    ])
      expect(() => readList({ csv: `address,amount,reference\n${A},1,${next}` }), next).toThrow(
        `Line 2: ${A},1,${next}\nHere a comma may have cut the amount in two. Write it like 1250.00, or put it in quotes.`,
      );
    // In whichever column the rest lands, and with cells too many.
    expect(() => readList({ csv: `address,amount\n${A},1,250` })).toThrow('Here a comma may have cut');
    expect(() => readList({ csv: `name,address,amount,note\nAda,${A},$1,250.50` })).toThrow('Here a comma may have cut');
    expect(() => readList({ csv: `address,amount,reference\n${A},1,250\n${B},2,\n${B},2,500` })).toThrow('The same in 1 more.');
    // Nothing can have been cut here.
    for (const row of ['1,', '1', '1,r250', '1,é', '"1",250', '1,"250"', '1.00,250', '1.5,250'])
      expect(readList({ csv: `address,amount,reference\n${A},${row}` })[0]!.amount, row).toBe(
        parseAmount(row.startsWith('1.5') ? '1.5' : '1'),
      );
    for (const s of [';', '\t'])
      expect(readList({ csv: `address${s}amount${s}reference\n${A}${s}1${s}250` })[0]!.amount).toBe(parseAmount('1'));
    expect(readList({ csv: `address,reference,amount\n${A},250,1` })[0]!.amount).toBe(parseAmount('1'));
  });
  it('in the order of our own example a whole amount can follow any reference', () => {
    for (const reference of ['1001', '250', '2026-12', '#7', '=1'])
      expect(readList({ csv: `name,address,reference,amount\nAda,${A},${reference},800` })).toMatchObject([
        { reference, amount: parseAmount('800') },
      ]);
  });
  it('no row has more cells than the first one, also when they are empty', () => {
    for (const row of [`${A};1;`, `${A};1;;`, `${A};1;Ada`, `Müller; Jo;${A};1`])
      expect(() => readList({ csv: `address;amount\n${row}` }), row).toThrow(/^Line 2: .+\nThis row has more cells than the first row\./);
    expect(reads(`address;amount;name\n${A};1\n${B};2;`)).toHaveLength(2);
  });
  it('a quote in the middle of a quoted cell is not guessed at', () => {
    for (const cell of ['"12"50', '"1" "250"', '"Zoë "Ace" B"'])
      expect(() => readList({ csv: `address,amount,name\n${A},${cell},x` })).toThrow('Line 2: something stands behind a closing quote');
    expect(reads(`address,amount\n${A},"12"  `)[0]![1]).toBe(parseAmount('12'));
  });
  it.each([
    ['1.250', 'This can be 1250 or 1.25. Write 1250, or 1.25.'],
    ['12.500', 'This can be 12500 or 12.5. Write 12500, or 12.5.'],
    ['2.000', 'This can be 2000 or 2. Write 2000, or 2.'],
    ['1.125', 'This can be 1125 or 1.125. Write 1125, or an amount with at most two decimals.'],
  ])('%s in a file is refused, and a program is asked about it', (amount, message) => {
    const said = (list: Parameters<typeof readList>[0]) => checkList(readList(list), known()).problems;
    const problem = { code: 'amount_two_ways', message };
    expect(said({ csv: `address;amount\n${A};${amount}` })).toEqual([{ ...problem, line: 2, level: 'error' }]);
    const small = /or ([\d.]+)\.$/.exec(message)?.[1];
    // Nobody can be paid 1.125, so for that one only the other way is left.
    if (small === undefined) return;
    if (parseAmount(amount) <= parseAmount('1000'))
      expect(said({ lines: [{ address: A, amount }] })).toEqual([{ ...problem, line: 1, level: 'warning' }]);
    expect(said({ csv: `address;amount\n${A};${small}` })).toEqual([]);
  });
  it.each(['0.125', '1250.500', '1.25', '1.2500', '1.25000'])('%s can only be read in one way', (amount) => {
    expect(readList({ csv: `address;amount\n${A};${amount}` })[0]!.amount).toBe(parseAmount(amount));
  });
  it('counts the lines as a spreadsheet does, with the heading, empty rows and cells of several lines', () => {
    const csv = `\r\nname,address,amount\r\n"Ada\nLovelace",${A},1\r\n\r\n,,\r\nBen,${B},2\r\n`;
    expect(readList({ csv }).map((l) => [l.line, l.name])).toEqual([
      [3, 'Ada Lovelace'],
      [6, 'Ben'],
    ]);
    expect(codes(`address,amount\n${A},1\n\n${A},x`)).toEqual(['4 amount_not_valid']);
    expect(check(`address,amount,reference\n${A},1,r\n\n${B},1,r`).problems[0]).toMatchObject({
      line: 4,
      message: 'Line 2 has the same reference.',
    });
    expect(readList({ lines: [A, B].map((address) => ({ address, amount: '1' })) }).map((l) => l.line)).toEqual([1, 2]);
  });
  it('refuses a file whose letters were lost', () => {
    expect(() => readList({ csv: `name;address;amount\nAda;${A};1\nJos\ufffd M\ufffdller;${B};2` })).toThrow(
      'Line 3: letters were lost in "Jos\ufffd M\ufffdller". Save the file as "CSV UTF-8" and read it again.',
    );
  });
  it('drops characters that a database or page cannot carry', () => {
    expect(clean('a\u0000b\u200b \ud800 c\n')).toBe('a b \ufffd c');
    expect(clean('Zoë 🎉 李')).toBe('Zoë 🎉 李');
  });
  it('wants a file or lines, not both and not neither', () => {
    expect(() => readList({})).toThrow();
    expect(() => readList({ csv: 'x', lines: [{ address: A, amount: '1' }] })).toThrow();
  });
});

it('a file of another program: it says which columns it found, what to rename, and that totals would be paid as well', () => {
  const csv = `line,at,account,paid_to,role,amount\nshare,now,1,${A},leader,1.12345678\nearned_in_period,now,,${A},recipient,1.12345678`;
  expect(() => readList({ csv })).toThrow(/It has: line, at, account, paid_to, role, amount\. Rename .* take out totals/);
});

describe('every line is checked', () => {
  it.each([
    ['', 'address_missing'],
    ['0x1234', 'address_not_valid'],
    ['bo.eth', 'address_is_a_name'],
    [A.replace('eAed', 'eaed'), 'address_checksum_wrong'],
    [`0x${'0'.repeat(40)}`, 'address_nobody'],
    [TOKEN, 'address_is_the_token'],
    [DESK, 'address_is_the_desk'],
    [FIRM, 'address_is_the_firm'],
  ])('address %j: %s', (address, code) => {
    expect(codes(`address,amount\n${address},5`)).toEqual([`2 ${code}`]);
  });
  it.each([
    ['', 'amount_missing'],
    ['0', 'amount_zero'],
    ['0.000000', 'amount_zero'],
    ['-5', 'amount_negative'],
    ['1.1234567', 'amount_too_fine'],
    ['0.001', 'amount_too_fine'],
    ['12.125', 'amount_two_ways'],
    ['12.1250', 'amount_too_fine'],
    ['"1,250"', 'amount_has_comma'],
    ['"12,5"', 'amount_has_comma'],
    ['12.50 USDC', 'amount_not_valid'],
    ['1e3', 'amount_not_valid'],
    ['$5', 'amount_not_valid'],
    ['NaN', 'amount_not_valid'],
    ['0x10', 'amount_not_valid'],
    ['007', 'amount_not_valid'],
  ])('amount %j: %s', (amount, code) => {
    expect(codes(`address,amount\n${A},${amount}`)).toEqual([`2 ${code}`]);
  });
  it.each([
    ['$12.50', 'Take the currency out: 12.50'],
    ['12.50 USDC', 'Take the currency out: 12.50'],
    ['CHF\u00a080', 'Take the currency out: 80'],
    ['US$ 1250.5', 'Take the currency out: 1250.5'],
    ['1.250 €', 'Take the currency out. This can be 1250 or 1.25. Write 1250, or 1.25.'],
    ['80,00 €', 'Take the currency out. Write the amount with a point and without thousands separators, like 1250.50.'],
    // Not a currency, so we do not say what the number is.
    ['1250k', 'This is not an amount. Write a plain number, like 1250.50.'],
    ['5 Mio', 'This is not an amount. Write a plain number, like 1250.50.'],
  ])('amount %s: %s', (amount, message) => {
    expect(check(`address;amount\n${A};${amount}`).problems.map((p) => p.message)).toEqual([message]);
  });
  it('an address in one case is fine, whichever case', () => {
    expect(codes(`address,amount\n${A.toLowerCase()},1\n0x${B.slice(2).toUpperCase()},1`)).toEqual([]);
  });
  it('refused by the token, or a contract', () => {
    expect(codes(`address,amount\n${A},1\n${B},1`, { blocked: new Set([A.toLowerCase()]), contracts: new Set([B.toLowerCase()]) })).toEqual(
      ['2 address_blocked', '3 address_is_a_contract'],
    );
  });
  // Catches: dollars paid to a contract of ours, which can never come back out. Another network may not know it as a contract, so that alone would say nothing.
  it.each([
    ['this desk elsewhere', ON_THE_NETWORK],
    ['this desk by its code', deskPlace(TOKEN).address],
    ['a stop order', '0xc9Ef086E54E8F5c358F29F0220D8684bA1E20d62'],
    ['a repeated order', '0x61FCa4bafE6c7dAb826F161f7069ae246d182cD3'],
    ...allSavingsPlaces(TOKEN).map(({ address }, i): [string, string] => [`savings, contract ${i + 1}`, address]),
  ])('nobody can be paid at the address of %s', (_, address) => {
    expect(codes(`address,amount\n${address},5\n${B},5`)).toEqual(['2 address_nobody']);
    expect(codes(`address,amount\n${address},5`, { contracts: new Set([address.toLowerCase()]) })).toEqual(['2 address_nobody']);
  });
  it('a reference twice in the list, or used by another payout', () => {
    expect(codes(`address,amount,reference\n${A},1,x\n${B},1,x`)).toEqual(['3 reference_twice']);
    expect(codes(`address,amount,reference\n${A},1,x`, { takenReferences: new Map([['x', 'November']]) })).toEqual([
      '2 reference_already_used',
    ]);
  });
  it('the same address twice is a warning, but its limit counts both lines', () => {
    expect(codes(`address,amount\n${A},1\n${A},2`)).toEqual(['3 address_twice']);
    expect(codes(`address,amount\n${A},600\n${B},1\n${A},600`)).toEqual([
      '2 over_limit_per_person',
      '4 over_limit_per_person',
      '4 address_twice',
    ]);
  });
  it('the same person and amount, or the same whole list, as before', () => {
    expect(
      codes(`address,amount\n${A},5.0`, {
        earlier: new Map([[`${A.toLowerCase()}|5`, { title: 'November', amount: '5', paidAt: null }]]),
        sameListAs: () => 'November',
      }),
    ).toEqual(['list same_list_as_before', '2 paid_before']);
  });
  it('the same person in a payout that is not paid yet, whatever the amount, with the sum of all', () => {
    const waits = (title: string, amount: string, name: string | null = 'Ada') => ({ title, name, amount: parseAmount(amount) });
    const open = new Map([
      [A.toLowerCase(), [waits('December', '900')]],
      [B.toLowerCase(), [waits('One', '1', null), waits('Two', '2'), waits('Three', '3'), waits('Four', '4')]],
    ]);
    const { problems, errors } = check(`address,amount\n${A},400\n${B},5\n${A},50`, { open });
    expect(errors).toBe(0);
    expect(problems.filter((p) => p.code === 'in_open_payout')).toEqual([
      {
        line: 2,
        level: 'warning',
        code: 'in_open_payout',
        message:
          'This address is also in "December" (Ada, 900 USDC), which is not paid yet and still can be. With this list it gets 1350 USDC in all.',
      },
      {
        line: 3,
        level: 'warning',
        code: 'in_open_payout',
        message: expect.stringMatching(
          /"One" \(1 USDC\) and "Two" \(Ada, 2 USDC\) and "Three" .* and 1 more, which are not .* gets 15 USDC in all\.$/,
        ),
      },
    ]);
  });
  it('too many people, and too much in all', () => {
    expect(codes(['address,amount', ...Array.from({ length: 6 }, (_, i) => `0x${String(i + 1).repeat(40)},1`)].join('\n'))).toEqual([
      'list too_many_people',
    ]);
    expect(codes(`address,amount\n0x${'1'.repeat(40)},1000\n0x${'2'.repeat(40)},1000\n0x${'3'.repeat(40)},500.01`)).toEqual([
      'list over_limit_per_payout',
    ]);
  });
});

// Catches: 1.11, 0.99 and 0.001, of which the page says $2.10 and $2.101 leaves.
it('a line with parts of a cent is refused whichever way the list came, also one that was stored before', () => {
  const amounts = ['1.11', '0.99', '0.001'],
    people = [A, B, `0x${'3'.repeat(40)}`],
    lines = readList({ lines: people.map((address, i) => ({ address, amount: amounts[i]! })) }),
    csv = readList({ csv: `address,amount\n${people.map((address, i) => `${address},${amounts[i]}`).join('\n')}` }),
    says = 'Write this amount with at most two decimals, like 1250.50. Parts of a cent can’t be paid.';
  for (const [list, line] of [
    [lines, 3],
    [csv, 4],
  ] as const)
    expect(checkList(list, known())).toMatchObject({
      problems: [{ line, level: 'error', code: 'amount_too_fine', message: says }],
      total: null,
      hash: null,
    });
  // Said once, also where a program's amount could be read in two ways.
  expect(checkList(readList({ lines: [{ address: A, amount: '1.125' }] }), known()).problems.map((p) => p.code)).toEqual([
    'amount_too_fine',
  ]);
  // Zeros behind the cents are no parts of one.
  expect(check(`address,amount\n${A},1.110000\n${B},0.9900`)).toMatchObject({ problems: [], total: parseAmount('2.1') });
});

it('adds up exactly, and gives no total and no fingerprint while something is wrong', () => {
  const good = check(`address,amount\n${A},0.1\n${B},0.2`);
  expect(good).toMatchObject({ errors: 0, warnings: 0, total: parseAmount('0.3') });
  expect(good.hash).toMatch(/^0x[0-9a-f]{64}$/);
  expect(check(`address,amount\n${B},0.2\n${A},0.1`).hash).not.toBe(good.hash);
  expect(check(`address,amount\n${A},0.1\n${B},x`)).toMatchObject({ errors: 1, total: null, hash: null });
});

it('two payouts are for the same thing by their words: the same ones, or all of one in the other', () => {
  const same = (own: string, was: string) => sameThing(own, was);
  for (const [own, was] of [
    ['January 2027', 'january  2027!'],
    ['January 2027', 'January 2027 wages'],
    ['January 2027 wages', 'January 2027'],
    ['December', 'December wages'],
    ['Payout', 'payout'],
  ] as const)
    expect(same(own, was), `${own} / ${was}`).toBe(true);
  for (const [own, was] of [
    ['February 2027', 'January 2027'],
    ['January wages', 'Wages'],
    ['January 20271', 'January 2027'],
    ['Payout', 'December payout'],
    ['', ''],
    ['!', '?'],
    ['January 2027', ''],
  ] as const)
    expect(same(own, was), `${own} / ${was}`).toBe(false);
});
