import { describe, expect, it } from 'vitest';
import { ProviderSettlementError } from './errors.js';
import { SETTLEMENT_FILE_COLUMNS, parseSettlementCsv, type SettlementFileMeta } from './file.js';

const META: SettlementFileMeta = { providerId: 'test-provider', fileId: 'f1', currency: 'USD', payoutTotal: '96.80' };
const HEADER = SETTLEMENT_FILE_COLUMNS.join(',');

function refusal(text: string): string {
  try {
    parseSettlementCsv(META, text);
  } catch (err) {
    expect(err).toBeInstanceOf(ProviderSettlementError);
    return (err as ProviderSettlementError).code;
  }
  throw new Error('expected a refusal');
}

describe('parseSettlementCsv', () => {
  it('reads the canonical CSV into lines that keep amounts as decimal strings', () => {
    const text = [
      `${String.fromCharCode(0xfeff)}${HEADER.toUpperCase()}`,
      'l1,charge,p1,card,USD,100.00,3.20,10.00,86.80,2026-03-02,',
      '',
      'r1,reserve_release,"p,0",,USD,10.00,0,0,10.00,2026-04-01,2026-01-01',
      'x1,adjustment,"say ""hi""",,USD,0,0,0,0,2026-04-01,\r',
    ].join('\n');
    const f = parseSettlementCsv(META, text);
    expect(f).toEqual({
      ...META,
      lines: [
        {
          lineId: 'l1',
          kind: 'charge',
          paymentRef: 'p1',
          method: 'card',
          currency: 'USD',
          gross: '100.00',
          fee: '3.20',
          reserveHeld: '10.00',
          net: '86.80',
          valueDate: '2026-03-02',
          heldOn: null,
        },
        {
          lineId: 'r1',
          kind: 'reserve_release',
          paymentRef: 'p,0',
          method: '',
          currency: 'USD',
          gross: '10.00',
          fee: '0',
          reserveHeld: '0',
          net: '10.00',
          valueDate: '2026-04-01',
          heldOn: '2026-01-01',
        },
        expect.objectContaining({ lineId: 'x1', kind: 'adjustment', paymentRef: 'say "hi"', heldOn: null }),
      ],
    });
  });

  it.each([
    ['no text at all', ''],
    ['only blank rows', '\n \r\n'],
    ['a header and no lines', `${HEADER}\n`],
  ])('refuses an empty file: %s', (_, text) => {
    expect(refusal(text)).toBe('pay.settlement_file_empty');
  });

  it.each([
    ['a header in another order', `kind,line_id,${SETTLEMENT_FILE_COLUMNS.slice(2).join(',')}\nl1,charge,p1,card,USD,1,0,0,1,2026-03-02,`],
    ['a header missing a column', `${SETTLEMENT_FILE_COLUMNS.slice(1).join(',')}\ncharge,p1,card,USD,1,0,0,1,2026-03-02,`],
    ['a row with too few fields', `${HEADER}\nl1,charge,p1,card,USD,1,0,0,1,2026-03-02`],
    ['a row with too many fields', `${HEADER}\nl1,charge,p1,card,USD,1,0,0,1,2026-03-02,,x`],
    ['an unclosed quote', `${HEADER}\nl1,charge,"p1,card,USD,1,0,0,1,2026-03-02,`],
    ['text after a closing quote', `${HEADER}\nl1,charge,"p1"x,card,USD,1,0,0,1,2026-03-02,`],
    ['a quote inside a plain field', `${HEADER}\nl1,charge,p"1,card,USD,1,0,0,1,2026-03-02,`],
  ])('refuses %s, naming the row', (_, text) => {
    expect(refusal(text)).toBe('pay.settlement_file_invalid');
  });

  it('names the row that broke', () => {
    expect(() => parseSettlementCsv(META, `${HEADER}\nl1,charge,p1,card,USD,1,0,0,1,2026-03-02,\nl2,charge`)).toThrow(/row 3/u);
  });

  it('refuses a body that is not text', () => {
    expect(() => parseSettlementCsv(META, Buffer.from('x'))).toThrow(ProviderSettlementError);
  });
});
