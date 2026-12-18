import { describe, expect, it } from 'vitest';
import {
  ANY_COUNTRY,
  InstrumentError,
  MAX_PATTERN_LENGTH,
  METHOD_ID_PAD_CLASS,
  METHOD_ID_PAD_SQL,
  MAX_VALUE_LENGTH,
  fingerprintDetails,
  methodIdFromOfferEntry,
  methodIdKey,
  methodsWithLiveDestination,
  missingSellDestinations,
  normaliseCountry,
  normaliseMethodId,
  parseFieldSpecs,
  pickSchema,
  sellOfferBoardable,
  validateDetails,
  type MethodSchema,
} from './instruments.js';

const schema = (fields: unknown[], overrides: Partial<MethodSchema> = {}): MethodSchema => ({
  methodId: 'test-method',
  country: ANY_COUNTRY,
  label: 'Test method',
  enabled: true,
  fields: parseFieldSpecs(fields),
  settlement: { instant: true },
  kind: 'transfer',
  noteRules: null,
  cashRules: null,
  ...overrides,
});

describe('normalising the keys of the registry', () => {
  it('accepts an alpha-2 country and the wildcard, and nothing else', () => {
    expect(normaliseCountry('de')).toBe('DE');
    expect(normaliseCountry(' ng ')).toBe('NG');
    expect(normaliseCountry(ANY_COUNTRY)).toBe(ANY_COUNTRY);

    for (const bad of ['DEU', 'D', '', '12', 'D1']) {
      expect(() => normaliseCountry(bad)).toThrow(InstrumentError);
    }
  });

  it('accepts a method id that can safely be a key, and nothing else', () => {
    expect(normaliseMethodId('Bank-Transfer_2')).toBe('bank-transfer_2');
    for (const bad of ['', '2fast', 'has space', 'has/slash', 'a'.repeat(65)]) {
      expect(() => normaliseMethodId(bad)).toThrow(InstrumentError);
    }
  });

  it('keys two spellings of the same method to the same string, without refusing either', () => {
    for (const spelling of ['bank_transfer', 'Bank_Transfer', 'BANK_TRANSFER', '  bank_transfer  ']) {
      expect(methodIdKey(spelling)).toBe('bank_transfer');
    }

    expect(methodIdKey(normaliseMethodId('Bank-Transfer_2'))).toBe(normaliseMethodId('Bank-Transfer_2'));

    expect(methodIdKey('other_rail')).not.toBe(methodIdKey('bank_transfer'));

    for (const hostile of ['', '2fast', 'has space', 'has/slash', 'a'.repeat(500)]) {
      expect(() => methodIdKey(hostile)).not.toThrow();
    }
  });

  it('names in its SQL pad class exactly the characters trim() strips', () => {
    const pad = new RegExp(`^[${METHOD_ID_PAD_CLASS}]$`);
    for (let cp = 0; cp <= 0xffff; cp++) {
      const ch = String.fromCharCode(cp);
      expect(pad.test(ch), `U+${cp.toString(16).padStart(4, '0')}`).toBe(ch.trim() === '');
    }
    const sqlTrim = new RegExp(METHOD_ID_PAD_SQL, 'g');
    expect('\u00a0\u000bBank Transfer\u3000\ufeff'.replace(sqlTrim, '')).toBe('Bank Transfer');
  });
});

describe('an operator’s field list', () => {
  it('needs at least one field', () => {
    expect(() => parseFieldSpecs([])).toThrow(/at least one field/);
    expect(() => parseFieldSpecs('not a list')).toThrow(InstrumentError);
  });

  it('defaults a field to required', () => {
    expect(parseFieldSpecs([{ key: 'a', label: 'A' }])[0]!.required).toBe(true);
    expect(parseFieldSpecs([{ key: 'a', label: 'A', required: false }])[0]!.required).toBe(false);
  });

  it('rejects a duplicate key, a missing label and an unusable key', () => {
    expect(() =>
      parseFieldSpecs([
        { key: 'a', label: 'A' },
        { key: 'a', label: 'Also A' },
      ]),
    ).toThrow(/declared twice/);
    expect(() => parseFieldSpecs([{ key: 'a', label: '  ' }])).toThrow(/label/);
    expect(() => parseFieldSpecs([{ key: 'Not A Key', label: 'A' }])).toThrow(/not a usable field key/);
  });

  it('compiles the pattern at registration, in front of the operator', () => {
    expect(() => parseFieldSpecs([{ key: 'a', label: 'A', pattern: '[unclosed' }])).toThrow(/valid regular expression/);
    expect(() => parseFieldSpecs([{ key: 'a', label: 'A', pattern: 'x'.repeat(MAX_PATTERN_LENGTH + 1) }])).toThrow(/longer than/);
    expect(parseFieldSpecs([{ key: 'a', label: 'A', pattern: '[0-9]{4}' }])[0]!.pattern).toBe('[0-9]{4}');
  });

  it('refuses a pattern whose automaton would be too large to run cheaply', () => {
    expect(() => parseFieldSpecs([{ key: 'a', label: 'A', pattern: '(a{100}){100}' }])).toThrow(InstrumentError);
    expect(() => parseFieldSpecs([{ key: 'a', label: 'A', pattern: 'a{5000}' }])).toThrow(/repetition count above/);
  });

  it('refuses a construct the validator cannot run, and says which', () => {
    for (const [pattern, why] of [
      ['(?=x)a', /lookahead/],
      ['(?<=x)a', /lookbehind/],
      ['(a)\\1', /backreference/],
      ['\\bx', /word boundary/],
      ['\\p{L}+', /Unicode property/],
    ] as const) {
      expect(() => parseFieldSpecs([{ key: 'a', label: 'A', pattern }]), pattern).toThrow(InstrumentError);
      expect(() => parseFieldSpecs([{ key: 'a', label: 'A', pattern }]), pattern).toThrow(why);
    }
  });
});

describe('the pattern that used to be a denial of service', () => {
  it('does not block, and the answer is still right', () => {
    const patterned = schema([{ key: 'code', label: 'Code', pattern: '(a+)+b' }]);
    const attack = 'a'.repeat(33);

    expect(() => validateDetails(patterned, { code: attack })).toThrow(/expected format/);
  });

  it('is bounded at the value cap, which is where the old engine was hopeless', () => {
    const attack = 'a'.repeat(MAX_VALUE_LENGTH);

    for (const pattern of ['(a+)+b', '(a|a)*b', '(a*)*b', '([a-z]+)*!', '(a|aa)+c']) {
      const patterned = schema([{ key: 'code', label: 'Code', pattern }]);
      expect(() => validateDetails(patterned, { code: attack }), pattern).toThrow(/expected format/);
    }
  });
});

describe('what registration accepts is what validation runs', () => {
  const CURRENCY_ISH = ['\\$', '\\d+\\$', '^\\d+\\$', '\\d+\\$$', '^\\d+\\$$', '[0-9]+\\.[0-9]{2}\\$', '\\$[0-9]+'];

  it('accepts an escaped dollar sign at registration', () => {
    for (const pattern of CURRENCY_ISH) {
      expect(() => parseFieldSpecs([{ key: 'amount', label: 'Amount', pattern }]), pattern).not.toThrow();
    }
  });

  it('then runs it correctly at save, instead of throwing a SyntaxError', () => {
    const amount = schema([{ key: 'amount', label: 'Amount', pattern: '\\d+\\$' }]);

    expect(validateDetails(amount, { amount: '1234$' })).toEqual({ amount: '1234$' });
    try {
      validateDetails(amount, { amount: '1234' });
      throw new Error('should have refused');
    } catch (err) {
      expect(err).toBeInstanceOf(InstrumentError);
      expect((err as InstrumentError).field).toBe('amount');
    }
  });

  it('registers and matches the anchored currency pattern from the ruling', () => {
    expect(() => parseFieldSpecs([{ key: 'amount', label: 'Amount', pattern: '^\\d+\\$$' }])).not.toThrow();

    const amount = schema([{ key: 'amount', label: 'Amount', pattern: '^\\d+\\$$' }]);
    expect(validateDetails(amount, { amount: '5$' })).toEqual({ amount: '5$' });
    expect(validateDetails(amount, { amount: '1234$' })).toEqual({ amount: '1234$' });
    expect(() => validateDetails(amount, { amount: '5' })).toThrow(/expected format/);
  });

  it('still reads a bare trailing $ as the anchor', () => {
    const anchored = schema([{ key: 'code', label: 'Code', pattern: '\\d+$' }]);
    expect(validateDetails(anchored, { code: '1234' })).toEqual({ code: '1234' });
    expect(() => validateDetails(anchored, { code: '1234$' })).toThrow(/expected format/);
  });

  it('holds as a property: nothing that registers can throw at save', () => {
    const CORPUS = [
      '[0-9]{4}',
      '^[0-9]{4}$',
      '\\$',
      '\\d+\\$',
      '^\\d+\\$',
      '\\\\',
      '\\.',
      '[A-Z]{2}[0-9]{2}[A-Z0-9]{1,30}',
      '(a+)+b',
      '\\w+([.-]\\w+)*',
      '[+-]?[0-9]+(\\.[0-9]{1,2})?',
      '(?:abc|def)+',
      '[\\d.-]{1,34}',
      '.*',
      '^$',
      'a|',
      '[^ ]+',
    ];
    const VALUES = ['', ' ', '1234', '12$', '$', '\\', '.', 'DE89370400440532013000', 'a'.repeat(64), 'a-b.c', '-12.50', 'abcdef'];

    let registered = 0;
    for (const pattern of CORPUS) {
      const specs = parseFieldSpecs([{ key: 'v', label: 'V', pattern, required: false }]);
      registered++;
      const s = schema([{ key: 'v', label: 'V', pattern, required: false }]);
      expect(specs[0]!.pattern).toBe(pattern);

      for (const value of VALUES) {
        try {
          validateDetails(s, { v: value });
        } catch (err) {
          expect(err, `${pattern} vs ${JSON.stringify(value)}`).toBeInstanceOf(InstrumentError);
        }
      }
    }
    expect(registered).toBe(CORPUS.length);
  });

  it('rejects nonsensical length bounds', () => {
    expect(() => parseFieldSpecs([{ key: 'a', label: 'A', minLength: 10, maxLength: 4 }])).toThrow(/minLength above maxLength/);
    expect(() => parseFieldSpecs([{ key: 'a', label: 'A', maxLength: 0 }])).toThrow(/outside/);
    expect(() => parseFieldSpecs([{ key: 'a', label: 'A', minLength: 1.5 }])).toThrow(/outside/);
  });
});

describe('a user’s details, against that list', () => {
  const s = schema([
    { key: 'account_reference', label: 'Account reference', required: true, minLength: 4 },
    { key: 'holder_name', label: 'Account holder', required: true },
    { key: 'note', label: 'Note', required: false, maxLength: 10 },
  ]);

  it('accepts exactly the declared fields, trimmed', () => {
    expect(validateDetails(s, { account_reference: '  1234  ', holder_name: 'A Person' })).toEqual({
      account_reference: '1234',
      holder_name: 'A Person',
    });
  });

  it('rejects an undeclared key rather than dropping it', () => {
    expect(() => validateDetails(s, { account_reference: '1234', holder_name: 'A', date_of_birth: '1990-01-01' })).toThrow(
      /declares no field "date_of_birth"/,
    );
  });

  it('treats a blank required field as missing', () => {
    for (const blank of ['', '   ', '\t\n']) {
      expect(() => validateDetails(s, { account_reference: blank, holder_name: 'A' })).toThrow(/required/);
    }
  });

  it('lets an optional field be absent, and drops it rather than storing ""', () => {
    const out = validateDetails(s, { account_reference: '1234', holder_name: 'A', note: '  ' });
    expect(Object.keys(out)).toEqual(['account_reference', 'holder_name']);
  });

  it('enforces the operator’s lengths and pattern', () => {
    expect(() => validateDetails(s, { account_reference: '12', holder_name: 'A' })).toThrow(/shorter than 4/);
    expect(() => validateDetails(s, { account_reference: '1234', holder_name: 'A', note: 'x'.repeat(11) })).toThrow(/longer than 10/);
    expect(() => validateDetails(s, { account_reference: '1234', holder_name: 'A', note: 'x'.repeat(MAX_VALUE_LENGTH + 1) })).toThrow(
      /longer than/,
    );

    const patterned = schema([{ key: 'code', label: 'Code', pattern: '[0-9]{4}' }]);
    expect(validateDetails(patterned, { code: '1234' })).toEqual({ code: '1234' });
    expect(() => validateDetails(patterned, { code: '1234abcd' })).toThrow(/expected format/);
    expect(() => validateDetails(schema([{ key: 'code', label: 'Code', pattern: '^[0-9]{4}$' }]), { code: 'x1234' })).toThrow();
  });

  it('never puts the value in the error message', () => {
    try {
      validateDetails(schema([{ key: 'code', label: 'Code', pattern: '[0-9]{4}' }]), { code: 'DE89370400440532013000' });
      throw new Error('should have thrown');
    } catch (err) {
      expect((err as Error).message).not.toContain('DE89370400440532013000');
      expect((err as InstrumentError).field).toBe('code');
    }
  });

  it('rejects a non-string value and a non-object payload', () => {
    expect(() => validateDetails(s, { account_reference: 1234, holder_name: 'A' })).toThrow(/must be text/);
    expect(() => validateDetails(s, ['1234'])).toThrow(InstrumentError);
    expect(() => validateDetails(s, null)).toThrow(InstrumentError);
  });
});

describe('the fingerprint', () => {
  const details = { b: '2', a: '1' };

  it('does not depend on key order', () => {
    expect(fingerprintDetails('m', 'DE', details)).toBe(fingerprintDetails('m', 'DE', { a: '1', b: '2' }));
  });

  it('changes when the destination changes', () => {
    expect(fingerprintDetails('m', 'DE', details)).not.toBe(fingerprintDetails('m', 'DE', { a: '1', b: '3' }));
    expect(fingerprintDetails('m', 'DE', details)).not.toBe(fingerprintDetails('m', 'NG', details));
    expect(fingerprintDetails('m', 'DE', details)).not.toBe(fingerprintDetails('other', 'DE', details));
  });

  it('is a sha256 hex digest', () => {
    expect(fingerprintDetails('m', 'DE', details)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('picking the schema that applies', () => {
  const wildcard = schema([{ key: 'a', label: 'A' }]);
  const specific = schema([{ key: 'b', label: 'B' }], { country: 'NG' });

  it('prefers an exact country over the wildcard', () => {
    expect(pickSchema([wildcard, specific], 'test-method', 'NG')).toBe(specific);
    expect(pickSchema([specific, wildcard], 'test-method', 'NG')).toBe(specific);
  });

  it('falls back to the wildcard only where there is no specific entry', () => {
    expect(pickSchema([wildcard, specific], 'test-method', 'DE')).toBe(wildcard);
  });

  it('returns null rather than a near miss', () => {
    expect(pickSchema([specific], 'test-method', 'DE')).toBeNull();
    expect(pickSchema([wildcard], 'another-method', 'DE')).toBeNull();
  });
});

describe('sell offers only advertise methods with a live destination', () => {
  it('reads method ids from string and { id } board shapes', () => {
    expect(methodIdFromOfferEntry('SEPA')).toBe('sepa');
    expect(methodIdFromOfferEntry({ id: 'Bank_Transfer' })).toBe('bank_transfer');
    expect(methodIdFromOfferEntry({})).toBeNull();
    expect(methodIdFromOfferEntry(null)).toBeNull();
    expect(methodIdFromOfferEntry(12)).toBeNull();
  });

  it('RED: a method with no live destination is not boardable', () => {
    const live = new Set(['sepa']);
    const declared = ['sepa', 'wise', { id: 'PayPal' }];
    expect(methodsWithLiveDestination(declared, live)).toEqual(['sepa']);
    expect(missingSellDestinations(declared, live)).toEqual(['wise', 'paypal']);
    expect(sellOfferBoardable(['wise'], live)).toBe(false);
    expect(sellOfferBoardable(['sepa', 'wise'], live)).toBe(true);
  });

  it('keeps declaration order and drops junk entries', () => {
    const live = new Set(['a', 'b']);
    expect(methodsWithLiveDestination([{ id: 'b' }, 'nope', 'a', { id: 'b' }], live)).toEqual([{ id: 'b' }, 'a', { id: 'b' }]);
  });

  it('an empty live set removes every method from a sell offer', () => {
    expect(methodsWithLiveDestination(['sepa'], new Set())).toEqual([]);
    expect(missingSellDestinations(['sepa', 'wise'], new Set())).toEqual(['sepa', 'wise']);
    expect(sellOfferBoardable(['sepa'], new Set())).toBe(false);
  });

  it('RED: an empty operator registry is not a payable rail', () => {
    const empty = new Set<string>();
    expect(methodsWithLiveDestination(['test-transfer', { id: 'bank_transfer' }], empty)).toEqual([]);
    expect(missingSellDestinations(['test-transfer'], empty)).toEqual(['test-transfer']);
    expect(sellOfferBoardable(['test-transfer'], empty)).toBe(false);
  });
});
