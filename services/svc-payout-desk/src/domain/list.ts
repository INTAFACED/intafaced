import type { LineInput, ListInput, Problem, ProblemCode } from '@intafaced/payout-desk-contract';
import { formatAmount, parseAmount, sum, type Amount } from '@intafaced/money-math';
import { isNobodys } from '@intafaced/personal-pay-vault/nobodys';
import { getAddress, type Address, type Hex } from 'viem';
import { listHash } from '../chain/desk.js';
import { TOKEN_DECIMALS } from '../chain/network.js';
import { Refusal } from '../errors.js';
import { toTokenUnits } from '../money.js';
import { sure, lowerHex } from '@intafaced/feature-kit';

/** Reads a list and says what is wrong with it. Nothing in here asks the chain or the database: what they say comes in as `Known`. */

export interface ReadLine {
  /** Its number in the file, as a spreadsheet counts: the heading and empty rows count too. Of a program's `lines` the first is 1. */
  readonly line: number;
  readonly name: string | null;
  readonly reference: string | null;
  readonly addressText: string;
  readonly amountText: string;
  /** Null when what was written cannot be read. */
  readonly address: Address | null;
  readonly amount: Amount | null;
  /** Pasted or from a file. There a person or a spreadsheet may have written `1.250` for 1250, so it is refused. A program is only warned. */
  readonly fromFile: boolean;
}

/**
 * Another payout of the firm that gives an address the same amount, or one that is for the same thing. `amount`: what it gives this address.
 * `paidAt`: null as long as it is not paid and still can be.
 */
export interface Earlier {
  readonly title: string;
  readonly amount: string;
  readonly paidAt: string | null;
}

/** What a payout gives one person. */
interface Paid {
  readonly title: string;
  readonly name: string | null;
  readonly amount: Amount;
}

export interface Known {
  readonly firmWallet: Address;
  /** The dollars themselves. */
  readonly token: Address;
  readonly contract: Address;
  readonly maxPeople: number;
  readonly maxPerPerson: Amount;
  readonly maxPerPayout: Amount;
  readonly blocked: ReadonlySet<string>;
  readonly contracts: ReadonlySet<string>;
  /** References of this firm that are paid or could still be paid by another payout, with that payout's title. */
  readonly takenReferences: ReadonlyMap<string, string>;
  /** `address|amount` of this firm's other payouts that the chain has, with the newest of them. The amount of one line, or of a person's lines together. */
  readonly earlier: ReadonlyMap<string, Earlier>;
  /** By address: what this firm's other payouts for the same thing have paid, see `sameThing`. Whatever the amount, the newest first. */
  readonly paidForThis: ReadonlyMap<string, ReadonlyArray<Paid & { readonly paidAt: string }>>;
  /** By address: what this firm has paid in the last seven days, whatever it was for, the newest first. */
  readonly lately: ReadonlyMap<string, ReadonlyArray<Paid & { readonly paidAt: string }>>;
  /**
   * By address: this firm's other payouts that are not paid and still can be, with the most that each can pay this address. `sameThing`: they
   * are for the same thing as this one.
   */
  readonly open: ReadonlyMap<string, ReadonlyArray<Paid & { readonly sameThing?: boolean }>>;
  /** What one approver is not enough for. Null when two approve this payout anyway, or when nobody asks for it. */
  readonly alone: Alone | null;
  /** The title of another payout with exactly this list. */
  readonly sameListAs: (hash: Hex) => string | null;
}

export interface Alone {
  readonly from: Amount;
  readonly isSafe: boolean;
  /** What else one approver was enough for. See `aloneInAnHour`. */
  readonly others: ReadonlyArray<{ readonly title: string; readonly amount: Amount }>;
}
/** Why one approver is not enough for this much, in words for the firm. Null when it is. */
export function secondNeeded({ from, isSafe, others }: Alone, amount: Amount): string | null {
  const all = others.reduce((sum, o) => sum + o.amount, amount);
  if (all < from) return null;
  const usdc = (n: Amount) => `${formatAmount(n).replace(/\B(?=(\d{3})+(?!\d))(?<!\..*)/g, ',')} USDC`;
  const together =
    amount >= from
      ? ''
      : `Together with ${named(others.map((o) => ({ ...o, name: null })))}, which can still be paid or ${others.length === 1 ? 'was' : 'were'} paid in the last hour, this is ${usdc(all)}. `;
  return `${together}From ${usdc(from)} on a second person has to approve. ${isSafe ? 'Set your Safe to ask for two signatures.' : 'Name one in your settings.'}`;
}

export interface CheckedList {
  readonly problems: Problem[];
  readonly errors: number;
  readonly warnings: number;
  /** Null while there is an error. */
  readonly total: Amount | null;
  readonly hash: Hex | null;
}

/** Text as a person typed it, without what a database, a page or a file cannot carry. */
export const clean = (text: string): string =>
  text
    .replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2060\ufeff]/gu, ' ')
    .replace(/[\ud800-\udfff]/gu, '\ufffd')
    .replace(/\s+/g, ' ')
    .trim();

const FIELDS = ['address', 'amount', 'name', 'reference'] as const satisfies readonly (keyof LineInput)[];
/** Without accents and capitals, and without the currency beside a word: `Montant (USDC)` is `montant`. */
const plainWord = (text: string): string => clean(text).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
const heading = (text: string): string => {
  const word = plainWord(text);
  return word.replace(/\s*(?:\(usdc\)|\[usdc\]|(?:in |en |em )?usdc)$/, '') || word;
};
/**
 * What the columns are called in the languages of the people who make such lists. A word that can mean two of them stands in none, such as "Konto"
 * or "Empfänger", or that is the same for everybody, such as "Verwendungszweck": then the list is refused, and the sentence names what to rename.
 */
export const HEADINGS: Record<keyof LineInput, ReadonlySet<string>> = {
  address: columns(`address, wallet, wallet address, to, recipient, account address,
    Adresse, Wallet-Adresse, Walletadresse, adresse du portefeuille, portefeuille, dirección, billetera, dirección de la billetera, monedero,
    indirizzo, portafoglio, indirizzo del portafoglio, endereço, carteira, endereço da carteira, adres, walletadres, portemonnee, alamat,
    alamat dompet, dompet, portfel, adres portfela, adress, plånbok, cüzdan, cüzdan adresi, адрес, кошелек, адрес кошелька, địa chỉ, ví, địa chỉ ví,
    地址, 钱包, 钱包地址, 錢包, 錢包地址, アドレス, ウォレット, ウォレットアドレス, 주소, 지갑, 지갑 주소`),
  amount: columns(`amount, usdc, payout, value, sum,
    Betrag, Summe, Auszahlung, montant, somme, importe, monto, cantidad, importo, somma, quantia, valor, montante, bedrag, som, jumlah, nominal,
    kwota, suma, belopp, summa, beløb, beløp, tutar, miktar, сумма, số tiền, 金额, 金額, 数量, 數量, 금액`),
  name: columns(`name, person, trader, member, username, user,
    voller Name, Mitarbeiter, Mitglied, nom, nom complet, employé, membre, nombre, nombre completo, empleado, miembro, nome,
    nome completo, dipendente, membro, funcionário, naam, medewerker, lid, nama, nama lengkap, karyawan, anggota, imię, imię i nazwisko, nazwa, namn,
    navn, ad, isim, ad soyad, имя, фио, tên, họ tên, họ và tên, 姓名, 名字, 名前, 氏名, 이름, 성명`),
  reference: columns(`reference, ref, id, payout id, payment id, account, account id, number,
    Referenz, Referenznummer, Zahlungs-ID, référence, référence du paiement, numéro, referencia, número,
    riferimento, numero, referência, referentie, kenmerk, betalingskenmerk, referensi, nomor, referencja, numer, referens,
    referanse, referans, референс, номер, mã, mã tham chiếu, 编号, 参考号, 編號, 参照, 参照番号, 番号, 참조, 번호`),
};
function columns(words: string): ReadonlySet<string> {
  return new Set(words.split(',').map(plainWord));
}

interface Cell {
  readonly text: string;
  /** In quotes, so nothing in it can be a part that a comma has cut off. */
  readonly quoted: boolean;
}
interface Row {
  /** As a spreadsheet counts: the first one is 1, and empty ones count. A heading that the app put over the list is 0. */
  readonly line: number;
  readonly cells: Cell[];
  /** As it stands in the file. */
  readonly text: string;
}
/** Splits a file into rows and cells. Quoted cells may hold the separator, line breaks and doubled quotes. Empty rows are left out. */
function parseCsv(text: string, firstLine: number): { separator: string; rows: Row[] } {
  const body = text.replace(/^\ufeff/, '');
  // The first row with something in it.
  const first = (body.split(/[\r\n]/).find((l) => /[^\s,;]/.test(l)) ?? '').replace(/"[^"]*"/g, '');
  const count = (c: string) => first.split(c).length - 1;
  const separator = [',', ';', '\t'].reduce((best, c) => (count(c) > count(best) ? c : best));
  const rows: Row[] = [];
  let line = firstLine;
  let cells: Cell[] = [];
  let cell = '';
  let quoted = false;
  let wasQuoted = false;
  let start = 0;
  const endCell = () => {
    cells.push({ text: cell, quoted: wasQuoted });
    cell = '';
    wasQuoted = false;
  };
  const endRow = (end: number) => {
    endCell();
    if (cells.some((c) => c.text.trim() !== '')) rows.push({ line, cells, text: body.slice(start, end) });
    cells = [];
    line++;
  };
  for (let i = 0; i < body.length; i++) {
    const c = sure(body[i]);
    if (quoted) {
      if (c !== '"') cell += c;
      else if (body[i + 1] === '"') cell += sure(body[++i]);
      else quoted = false;
    } else if (c === '"' && cell.trim() === '') {
      quoted = wasQuoted = true;
      cell = '';
    } else if (c === separator) endCell();
    else if (c === '\n' || c === '\r') {
      endRow(i);
      if (c === '\r' && body[i + 1] === '\n') i++;
      start = i + 1;
    } else if (!wasQuoted) cell += c;
    else if (c.trim() !== '')
      throw new Refusal(
        'payout_desk.list_not_readable',
        `Line ${line}: something stands behind a closing quote ("). A quote inside a cell is written twice.`,
      );
  }
  if (quoted) throw new Refusal('payout_desk.list_not_readable', 'A quote (") in the list is opened and never closed.');
  endRow(body.length);
  return { separator, rows };
}

/**
 * `1,250`, `12,50` and `333,3333333` without quotes are two cells in a list with commas, and what is cut off looks like a reference or a
 * name. We do not guess what it was. Behind a number without a point only something that can never be a part of it is taken: nothing, a
 * letter, or quotes.
 */
function mayBeCut({ cells }: Row, amountAt: number): boolean {
  const [amount, next] = [cells[amountAt], cells[amountAt + 1]];
  if (!amount || amount.quoted || !/\d/.test(amount.text) || amount.text.includes('.')) return false;
  return next !== undefined && !next.quoted && !/^(\p{L}|$)/u.test(clean(next.text));
}

/**
 * Three rules, and no guess. The first row names the columns. In a list with commas nothing doubtful stands behind a whole amount. No row has
 * more cells than the first one. An honest list can break them, and then the sentence says what to write. What still cannot be seen: a name or
 * a reference that has a comma and then a number in it, without quotes, in a row whose last cell is missing. To a person it looks right too.
 */
function linesOfCsv(text: string, added?: string): Array<LineInput & { line: number }> {
  const { separator, rows } = added === undefined ? parseCsv(text, 1) : parseCsv(`${added}\n${text}`, 0);
  const no = (why: string) => new Refusal('payout_desk.list_not_readable', why);
  if (rows.length === 0) throw no('The list is empty.');
  // What a reader puts there when it did not understand a letter. The name would stand like that on the person's own page.
  for (const { line, cells } of rows)
    for (const c of cells)
      if (clean(c.text).includes('\ufffd'))
        throw no(`Line ${line}: letters were lost in "${clean(c.text).slice(0, 100)}". Save the file as "CSV UTF-8" and read it again.`);
  const names = sure(rows.shift()).cells.map((c) => clean(c.text).toLowerCase());
  // The amount last: then nothing stands behind it that could be a part of it.
  const example = `For example: ${['name', 'address', 'reference', 'amount'].join(separator)}`;
  if (names.some((c) => c.startsWith('0x')))
    throw no(
      `The first row has to name the columns, so that no other number is taken for the amount. Put such a row above your list. ${example}`,
    );
  const at = { address: -1, amount: -1, name: -1, reference: -1 };
  for (const field of FIELDS) {
    const found = names.flatMap((c, i) => (HEADINGS[field].has(heading(c)) ? [i] : []));
    if (found.length > 1) throw no(`Two columns could be the ${field}: "${names[sure(found[0])]}" and "${names[sure(found[1])]}".`);
    at[field] = found[0] ?? -1;
  }
  if (at.address < 0 || at.amount < 0)
    throw no(
      `The first row must name the columns "address" and "amount", and if you like "name" and "reference". It has: ` +
        `${names.slice(0, 20).join(', ').slice(0, 300)}. Rename the column with the wallets to "address" and the one with the USDC to ` +
        `"amount". Keep one row for each payment: take out totals and check rows, or they are paid as well. ${example}`,
    );
  if (rows.length === 0) throw no('The list has a heading but no people.');
  if (rows.length > 5_000) throw no(`The list has ${rows.length} people. That is too many for one list.`);

  const refuse = (wrong: Row[], why: string) => {
    if (wrong.length === 0) return;
    const more = wrong.length === 1 ? '' : ` The same in ${wrong.length - 1} more.`;
    throw no(`Line ${sure(wrong[0]).line}: ${clean(sure(wrong[0]).text).slice(0, 700)}\n${why}${more}`);
  };
  refuse(
    separator === ',' ? rows.filter((r) => mayBeCut(r, at.amount)) : [],
    'Here a comma may have cut the amount in two. Write it like 1250.00, or put it in quotes.',
  );
  refuse(
    rows.filter((r) => r.cells.length > names.length),
    'This row has more cells than the first row. A name with a comma or a semicolon in it does that: put it in quotes. ' +
      'Empty cells at the end have to go, or get a name in the first row.',
  );
  // Never half of a letter that takes two places.
  const cell = (row: Row, i: number) =>
    clean(row.cells[i]?.text ?? '')
      .slice(0, 200)
      .replace(/[\ud800-\udbff]$/, '');
  return rows.map((r) => ({
    line: r.line,
    address: cell(r, at.address),
    amount: cell(r, at.amount),
    name: cell(r, at.name),
    reference: cell(r, at.reference),
  }));
}

export const CHECKSUM_WRONG = 'The capital and small letters of this address do not fit together, so a character is wrong. Copy it again.';
export function readAddress(text: string): Address | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(text)) return null;
  const letters = text.slice(2).replace(/\d/g, '');
  const mixed = letters !== letters.toLowerCase() && letters !== letters.toUpperCase();
  if (mixed && getAddress(text) !== text) return null;
  return lowerHex(text);
}
const AMOUNT = new RegExp(`^(0|[1-9]\\d{0,11})(\\.\\d{1,${TOKEN_DECIMALS}})?$`);
/** Nobody reads parts of a cent in a list, and they would leave all the same. So no list with them is ever asked for, however it came. */
const CENT = parseAmount('0.01');
const readAmount = (text: string): Amount | null => {
  const amount = AMOUNT.test(text) ? parseAmount(text) : null;
  return amount !== null && amount > 0n ? amount : null;
};

/** `1.250` is 1250 in half of the world and 1.25 in the other. Says so, with each written so that nobody can doubt it. Null: only one way. */
function twoWays(text: string): string | null {
  const [, whole, part] = /^([1-9]\d{0,2})\.(\d{3})$/.exec(text) ?? [];
  if (whole === undefined || part === undefined) return null;
  const big = whole + part;
  const small = `${whole}.${part}`.replace(/\.?0+$/, '');
  // 1.125 has parts of a cent, so only the other way can be paid.
  return `This can be ${big} or ${small}. ${small === text ? `Write ${big}, or an amount with at most two decimals.` : `Write ${big}, or ${small}.`}`;
}

/** `heading`: a first row that the app put over a list without one. The lines that a person hears about are then their own. */
export function readList(input: ListInput & { readonly heading?: string | undefined }): ReadLine[] {
  if ((input.csv === undefined) === (input.lines === undefined))
    throw new Refusal('payout_desk.list_not_readable', 'Send either `csv` or `lines`.');
  if (input.heading !== undefined && input.csv === undefined)
    throw new Refusal('payout_desk.list_not_readable', 'A `heading` goes over a `csv`.');
  const fromFile = input.lines === undefined;
  const lines = input.lines?.map((l, i) => ({ ...l, line: i + 1 })) ?? linesOfCsv(sure(input.csv), input.heading);
  return lines.map((l) => {
    const addressText = clean(l.address);
    const amountText = clean(l.amount);
    return {
      line: l.line,
      name: clean(l.name ?? '') || null,
      reference: clean(l.reference ?? '') || null,
      addressText,
      amountText,
      address: readAddress(addressText),
      amount: fromFile && twoWays(amountText) !== null ? null : readAmount(amountText),
      fromFile,
    };
  });
}

function whyNotAddress(text: string): [ProblemCode, string] {
  if (text === '') return ['address_missing', 'There is no address.'];
  if (/^0x[0-9a-fA-F]{40}$/.test(text)) return ['address_checksum_wrong', CHECKSUM_WRONG];
  if (/\.\w+$/.test(text)) return ['address_is_a_name', 'This is a name, not an address. Ask for the address that starts with 0x.'];
  return ['address_not_valid', 'This is not an address. An address is 0x and 40 more characters.'];
}
const TOO_FINE: [ProblemCode, string] = [
  'amount_too_fine',
  'Write this amount with at most two decimals, like 1250.50. Parts of a cent can’t be paid.',
];
const CURRENCY = String.raw`(?:us\$|\p{Sc}|usdc|usdt|usd|dollars?|eur|euros?|chf|gbp|inr|rs)`;
const AROUND = new RegExp(`^${CURRENCY}\\s*|\\s*${CURRENCY}$`, 'giu');
function whyNotAmount(text: string): [ProblemCode, string] {
  if (text === '') return ['amount_missing', 'There is no amount.'];
  const bare = text.replace(AROUND, '');
  if (bare !== text && /^\d/.test(bare)) {
    if (readAmount(bare) !== null && twoWays(bare) === null) return ['amount_not_valid', `Take the currency out: ${bare}`];
    return ['amount_not_valid', `Take the currency out. ${whyNotAmount(bare)[1]}`];
  }
  const both = twoWays(text);
  if (both !== null) return ['amount_two_ways', both];
  if (/^0*(\.0*)?$/.test(text)) return ['amount_zero', 'The amount is zero.'];
  if (text.startsWith('-')) return ['amount_negative', 'The amount is negative.'];
  if (/^\d+\.\d{7,}$/.test(text)) return TOO_FINE;
  if (/\d,\d/.test(text)) return ['amount_has_comma', 'Write the amount with a point and without thousands separators, like 1250.50.'];
  return ['amount_not_valid', 'This is not an amount. Write a plain number, like 1250.50.'];
}

/** The payouts somebody is also in, with what each gives them. */
export function named(
  others: ReadonlyArray<{ readonly title: string; readonly name: string | null; readonly amount: Amount; readonly paid?: boolean }>,
) {
  const all = others
    .slice(0, 3)
    .map((o) => `"${o.title}" (${o.name === null ? '' : `${o.name}, `}${formatAmount(o.amount)} USDC${o.paid ? ', paid' : ''})`);
  if (others.length > 3) all.push(`${others.length - 3} more`);
  return all.join(' and ');
}
/** What a new payment to the same people is for, as two people would compare it. */
export const spoken = (words: string): string =>
  clean(words)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** What stands there when nobody has said what a payout is for. */
const SAYS_NOTHING = ['payout', 'no title'];
/**
 * Whether a payout with this title is for what another one was for, by the words alone: they are the same, or one says all of the other.
 * "Wages" and "January wages" are two things, because a single word says too little.
 */
export function sameThing(title: string, other: string): boolean {
  const [own, was] = [spoken(title), spoken(other)];
  if (own === '' || was === '' || own === was) return own !== '' && own === was;
  if (SAYS_NOTHING.includes(own)) return false;
  return ` ${was} `.includes(` ${own} `) || (was.includes(' ') && ` ${own} `.includes(` ${was} `));
}
/**
 * The same people for another month: each payment gets a reference of its own, made of what it is for and who gets it. So a list for a month that
 * was paid is refused by the references as well, also when somebody has changed an amount in it. A reference that is there already stays.
 */
export function withReferences(lines: readonly ReadLine[], paidFor: string): ReadLine[] {
  const times = new Map<string, number>();
  return lines.map((l) => {
    if (l.reference !== null || l.address === null) return l;
    const nth = (times.get(l.address) ?? 0) + 1;
    times.set(l.address, nth);
    return { ...l, reference: `${paidFor}, ${l.address.slice(0, 8)}…${l.address.slice(-6)}${nth > 1 ? ` (${nth})` : ''}` };
  });
}

export const personKey = (address: string, amount: Amount): string => `${address}|${formatAmount(amount)}`;

export function checkList(lines: readonly ReadLine[], known: Known): CheckedList {
  const problems: Problem[] = [];
  const add = (level: Problem['level'], what: Omit<Problem, 'level'>) => problems.push({ level, ...what });
  const usdc = (amount: Amount) => `${formatAmount(amount)} USDC`;

  const perPerson = new Map<string, { sum: Amount; lines: number[] }>();
  const references = new Map<string, number>();
  /** Who is told already that a line has the same amount as before. */
  const alike = new Set<string>();
  lines.forEach((l) => {
    const n = l.line;
    const error = (code: ProblemCode, message: string) => add('error', { line: n, code, message });
    if (l.amount === null) error(...whyNotAmount(l.amountText));
    else if (l.amount % CENT !== 0n) error(...TOO_FINE);
    else {
      const both = twoWays(l.amountText);
      if (both !== null) add('warning', { line: n, code: 'amount_two_ways', message: both });
    }
    if (l.reference !== null) {
      const first = references.get(l.reference);
      const taken = known.takenReferences.get(l.reference);
      if (first !== undefined) error('reference_twice', `Line ${first} has the same reference.`);
      else references.set(l.reference, n);
      if (taken !== undefined) error('reference_already_used', `This reference is already paid or under way in "${taken}".`);
    }
    if (l.address === null) return error(...whyNotAddress(l.addressText));
    if (l.address === known.token) error('address_is_the_token', 'This is the address of USDC itself. Money sent there is lost.');
    else if (l.address === known.contract) error('address_is_the_desk', 'This is the address of the payout contract, not of a person.');
    else if (l.address === known.firmWallet) error('address_is_the_firm', 'This is the wallet that pays.');
    else if (isNobodys(l.address, { token: known.token }))
      error('address_nobody', 'This address belongs to nobody. Money sent there is lost.');
    else if (known.blocked.has(l.address)) error('address_blocked', 'USDC refuses transfers to this address.');
    else if (known.contracts.has(l.address))
      add('warning', {
        line: n,
        code: 'address_is_a_contract',
        message: 'This address is a contract. Make sure that the person can get USDC out of it.',
      });
    if (l.amount === null) return;
    const seen = perPerson.get(l.address) ?? { sum: 0n, lines: [] };
    if (seen.lines.length > 0) add('warning', { line: n, code: 'address_twice', message: `Line ${seen.lines[0]} pays the same address.` });
    seen.sum += l.amount;
    seen.lines.push(n);
    perPerson.set(l.address, seen);
    const before = known.earlier.get(personKey(l.address, l.amount));
    if (before === undefined || known.paidForThis.has(l.address)) return;
    alike.add(l.address);
    add('warning', {
      line: n,
      code: 'paid_before',
      message: `"${before.title}" already pays this address the same amount.`,
      earlier: before,
    });
  });
  // Whatever the amount: a cent more, or two lines instead of one, are no new payment by themselves. Said once for each person.
  // Another title and other amounts may still be the same payout again, when there is nobody in it who was not paid just now.
  const allLately = [...perPerson.keys()].every((address) => known.lately.has(address));
  for (const [address, { sum: here, lines: at }] of perPerson) {
    const forThis = known.paidForThis.get(address);
    const together = alike.has(address) ? undefined : known.earlier.get(personKey(address, here));
    const paid = forThis ?? (allLately && !alike.has(address) && together === undefined ? known.lately.get(address) : undefined);
    if (paid !== undefined) {
      const got = sum(paid.map((p) => p.amount));
      add('warning', {
        line: sure(at[0]),
        code: 'paid_before',
        message: `${forThis ? 'This address already got money for this' : 'This address was paid in the last seven days'}: ${named(paid)}. With this list it gets ${usdc(got + here)} in all.`,
        earlier: { title: sure(paid[0]).title, amount: formatAmount(got), paidAt: sure(paid[0]).paidAt },
      });
    } else if (together !== undefined)
      add('warning', {
        line: sure(at[0]),
        code: 'paid_before',
        message: `"${together.title}" already pays this address the same amount, all its lines together.`,
        earlier: together,
      });
  }
  // Whatever the amount: a payout that waits for money goes out as soon as there is some, and then they are paid twice.
  for (const [address, { sum: here, lines: at }] of perPerson) {
    const others = known.open.get(address) ?? [];
    if (others.length === 0) continue;
    const asked = others.find((o) => o.sameThing) ?? others.find((o) => o.amount === here);
    add('warning', {
      line: sure(at[0]),
      code: 'in_open_payout',
      message:
        `This address is also in ${named(others)}, which ${others.length === 1 ? 'is' : 'are'} not paid yet and still can be. ` +
        `With this list it gets ${usdc(others.reduce((sum, o) => sum + o.amount, here))} in all.`,
      ...(asked && { earlier: { title: asked.title, amount: formatAmount(asked.amount), paidAt: null } }),
    });
  }
  for (const { sum: all, lines: at } of perPerson.values())
    if (all > known.maxPerPerson)
      for (const n of at)
        add('error', {
          line: n,
          code: 'over_limit_per_person',
          message: `This address gets ${usdc(all)}. The limit for one person is ${usdc(known.maxPerPerson)}.`,
        });

  if (lines.length > known.maxPeople)
    add('error', {
      line: null,
      code: 'too_many_people',
      message: `The list has ${lines.length} people. One payout takes ${known.maxPeople}: split the list.`,
    });
  const all = sum(lines.map((l) => l.amount ?? 0n));
  if (all > known.maxPerPayout)
    add('error', {
      line: null,
      code: 'over_limit_per_payout',
      message: `The list adds up to ${usdc(all)}. The limit for one payout is ${usdc(known.maxPerPayout)}.`,
    });

  const alone = known.alone === null ? null : secondNeeded(known.alone, all);
  if (alone !== null) add('error', { line: null, code: 'second_approver_needed', message: alone });

  const failed = problems.some((p) => p.level === 'error');
  const hash = failed ? null : listHash(lines.map((l) => ({ address: sure(l.address), units: toTokenUnits(sure(l.amount)) })));
  const same = hash === null ? null : known.sameListAs(hash);
  if (same !== null)
    add('warning', {
      line: null,
      code: 'same_list_as_before',
      message: `This is exactly the list of "${same}". Go on only if these are new payments.`,
    });
  const order = (p: Problem) => [p.level === 'error' ? 0 : 1, p.line ?? 0] as const;
  problems.sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1]);
  return {
    problems,
    errors: problems.filter((p) => p.level === 'error').length,
    warnings: problems.filter((p) => p.level === 'warning').length,
    total: failed ? null : all,
    hash,
  };
}
