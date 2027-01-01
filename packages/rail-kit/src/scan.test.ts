import { expect, it } from 'vitest';
import { checksum, readCode, readShop } from './scan.js';
function field(id: string, value: string) {
  return id + String(value.length).padStart(2, '0') + value;
}
function sign(data: string) {
  const raw = '000201' + data + '6304';
  return raw + checksum(raw);
}
function account(gui: string) {
  return field('00', gui) + field('01', 'shop');
}
const id = field('51', account('ID.CO.QRIS.WWW')) + '53033605802ID';
const plain = { charge: null, asksTip: false, once: false, bill: null, until: null, accepted: null };
const why = (text: string, now?: number) => {
  const read = readCode(text, now);
  return read.ok ? 'read' : read.why;
};
/** One shop of each system: who is paid stands where that system keeps it. */
const SHOPS = {
  PayNow: [
    '26',
    [
      ['00', 'SG.PAYNOW'],
      ['01', '2'],
      ['02', '200012345K'],
      ['03', '1'],
    ],
    'SG',
    '702',
    'SGD',
    '200012345K',
  ],
  PromptPay: [
    '29',
    [
      ['00', 'A000000677010111'],
      ['01', '0066812345678'],
    ],
    'TH',
    '764',
    'THB',
    '0066812345678',
  ],
  DuitNow: [
    '26',
    [
      ['00', 'A0000006150001'],
      ['01', '501664'],
      ['02', '123456789'],
    ],
    'MY',
    '458',
    'MYR',
    '501664 / 123456789',
  ],
  Pix: [
    '26',
    [
      ['00', 'br.gov.bcb.pix'],
      ['01', 'loja@example.com'],
    ],
    'BR',
    '986',
    'BRL',
    'loja@example.com',
  ],
} as const;
type Abroad = keyof typeof SHOPS;
const inside = (pairs: readonly (readonly [string, string])[]) => pairs.map(([id, value]) => field(id, value)).join('');
const at = (scheme: Abroad, account?: readonly (readonly [string, string])[]) => {
  const [tag, own, country, iso] = SHOPS[scheme];
  return field(tag, inside(account ?? own)) + field('53', iso) + field('58', country);
};
const ABROAD = Object.keys(SHOPS) as Abroad[];
it('reads a shop of every system, and no code of one in the money or country of another', () => {
  expect(checksum('123456789')).toBe('29B1');
  for (const scheme of ABROAD) {
    const [, , , iso, currency, recipient] = SHOPS[scheme];
    const code = at(scheme) + field('54', '45.00') + field('59', 'Cafe');
    expect(readShop(sign(code))).toEqual({ ...plain, scheme, recipient, name: 'Cafe', currency, amount: '45.00' });
    expect(readShop(sign(at(scheme) + field('59', 'NA')))).toMatchObject({ name: null, amount: null });
    expect(why(sign(code.replace(`5303${iso}`, '5303840')))).toBe('other country');
    expect(why(sign(code.replace(/5802../, '5802US')))).toBe('other country');
  }
  expect(readShop(sign(field('26', account('ID.ACQUIRER.WWW')) + id))).toMatchObject({ scheme: 'QRIS', amount: null });
});
it('reads the codes that the systems publish themselves', () => {
  const retail = '00020201021126410014A000000615000101065016640209123456789520499995303458540510.005802MY5909QRCSDNBHD6005BANGI6304343F';
  expect(readShop(retail)).toMatchObject({ scheme: 'DuitNow', recipient: '501664 / 123456789', amount: '10.00', name: 'QRCSDNBHD' });
  const charity =
    '00020101021126430009SG.PAYNOW010120210T04SS0129D030110502QS51810007SG.SGQR011221073031741D020701.000103066003160402010503279060400000708202107305204000053037025802SG5925LOVING HEART MULTI-SERVIC6009Singapore6304A177';
  expect(readShop(charity)).toMatchObject({ scheme: 'PayNow', recipient: 'T04SS0129D', amount: null });
  const key = '123e4567-e12b-12d1-a456-426655440000';
  const pix = `00020126580014br.gov.bcb.pix0136${key}5204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D`;
  expect(readShop(pix)).toMatchObject({ scheme: 'Pix', recipient: key, name: 'Fulano de Tal', bill: null });
});
it('reads a bill in every system: its price, its number, and what the shop adds or asks', () => {
  for (const scheme of ABROAD) {
    const bill = field('01', '12') + at(scheme) + field('62', field('01', 'T-17'));
    const priced = bill + field('54', '45.50');
    expect(readShop(sign(priced))).toMatchObject({ scheme, amount: '45.50', once: true, bill: 'T-17' });
    expect(why(sign(bill))).toBe('no amount');
    const tips = [
      [field('55', '01'), { charge: null, asksTip: true }],
      [field('55', '02') + field('56', '2.50'), { charge: { fixed: '2.50' }, asksTip: false }],
      [field('55', '03') + field('57', '10'), { charge: { percent: '10' }, asksTip: false }],
    ] as const;
    for (const [tip, says] of tips) {
      if (scheme === 'Pix') expect(why(sign(priced + tip))).toBe('charge');
      else expect(readShop(sign(priced + tip))).toMatchObject(says);
    }
    for (const bad of [field('55', '02'), field('57', '5'), field('55', '03') + field('57', '0'), field('55', '01') + field('56', '2')])
      expect(why(sign(priced + bad))).toBe('charge');
  }
  const upi = 'upi://pay?pa=store@bank&tr=T-17&cu=INR&mode=02&am=45.50&mam=45.5&sign=MEUCIQ+a/b==';
  expect(readShop(upi)).toMatchObject({ amount: '45.50', once: true, bill: 'T-17' });
  expect(readShop('upi://pay?pa=store@bank&tr=null&am=')).toMatchObject({ amount: null, once: false, bill: null });
});
it('lets a Singapore code be paid until its last day there, and not after it', () => {
  const until = (day: string, open = '0') =>
    sign(
      at('PayNow', [
        ['00', 'SG.PAYNOW'],
        ['01', '0'],
        ['02', '+6591234567'],
        ['03', open],
        ['04', day],
      ]) + field('54', '4.80'),
    );
  const evening = Date.parse('2027-01-02T23:59:59+08:00');
  expect(readCode(until('20270102'), evening)).toMatchObject({ ok: true, shop: { until: '2027-01-02' } });
  expect(why(until('20270102'), evening + 1000)).toBe('over');
  expect(why(until('20270230'), evening)).toBe('not understood');
  expect(why(until('20270102', '0').replace('54044.80', ''), evening)).toBe('damaged');
  expect(
    why(
      sign(
        at('PayNow', [
          ['00', 'SG.PAYNOW'],
          ['01', '2'],
          ['02', '200012345K'],
          ['03', '0'],
        ]),
      ),
    ),
  ).toBe('no amount');
});
it('reads a Thai bill by its number, and a shop name in Thai', () => {
  const bill = (extra = '') =>
    field(
      '30',
      inside([
        ['00', 'A000000677010112'],
        ['01', '099400016550100'],
        ['02', 'INV17'],
      ]),
    ) +
    field('53', '764') +
    field('58', 'TH') +
    extra;
  expect(readShop(sign(bill(field('54', '120'))))).toMatchObject({ scheme: 'PromptPay', recipient: '099400016550100 / INV17', name: null });
  const beside = field(
    '31',
    inside([
      ['00', 'A000000677010113'],
      ['01', '03'],
    ]),
  );
  expect(why(sign(bill(beside)))).toBe('read');
  expect(why(sign(bill(field('29', inside(SHOPS.PromptPay[1])))))).toBe('two accounts');
  expect(why(sign(bill(field('64', field('00', 'TH') + field('01', 'ร้านกาแฟ')))))).toBe('read');
  expect(why(sign(bill(field('59', 'ร้านกาแฟ'))))).toBe('not understood');
});
it('refuses what would leave a doubt about who is paid, and says why', () => {
  const pix = (...rest: [string, string][]) => sign(at('Pix', [['00', 'br.gov.bcb.pix'], ...rest]));
  const thai = (...rest: [string, string][]) => sign(at('PromptPay', [['00', 'A000000677010111'], ...rest]));
  const said: [string, string][] = [
    [pix(['25', 'pix.example.com/qr/v2/17']), 'asks online'],
    [pix(['01', 'loja@example.com'], ['25', 'pix.example.com/qr/v2/17']), 'two accounts'],
    [pix(['01', 'loja@example.com'], ['03', '12345678']), 'not understood'],
    [pix(['01', '   ']), 'no account'],
    [sign(at('Pix') + field('80', field('00', 'br.gov.bcb.pix'))), 'not understood'],
    [thai(['01', '0066812345678'], ['02', '1234567890123']), 'two accounts'],
    [thai(['01', '0812345678']), 'no account'],
    [thai(['01', '0066812345678'], ['05', '123456']), 'not understood'],
    [
      sign(
        at('PromptPay', [
          ['00', 'A000000677010114'],
          ['01', '0066812345678'],
        ]),
      ),
      'not understood',
    ],
    [
      sign(
        at('DuitNow', [
          ['00', 'A0000006150001'],
          ['01', '501664'],
        ]),
      ),
      'no account',
    ],
    [sign(at('DuitNow').replace('000201', '000202')).replace('000201', '000203'), 'damaged'],
    [
      sign(
        at('PayNow', [
          ['00', 'SG.PAYNOW'],
          ['01', '1'],
          ['02', 'S1234567D'],
          ['03', '1'],
        ]),
      ),
      'no account',
    ],
    [sign(at('PayNow') + field('27', inside(SHOPS.PayNow[1]))), 'two accounts'],
    [sign(at('PayNow') + field('27', inside(SHOPS.DuitNow[1]))), 'two accounts'],
    [sign(at('PayNow') + field('65', 'later')), 'not understood'],
    [
      sign(
        field(
          '38',
          inside([
            ['00', 'A000000727'],
            ['01', '970436'],
          ]),
        ) + '53037045802VN',
      ),
      'unknown system',
    ],
    [sign(at('PayNow')).slice(0, -12), 'damaged'],
    [sign(at('PayNow') + field('54', '0')), 'amount'],
    ['upi://pay?pa=store@bank&am=5&mam=3', 'amount'],
    ['upi://pay?pa=store@bank&cu=USD', 'other country'],
    ['upi://pay?pn=Cafe', 'no account'],
    ...[
      'upi://payout?pa=store@bank',
      'upi://pay/other?pa=store@bank',
      'upi://pay@evil?pa=store@bank',
      'upi://mandate?pa=store@bank',
      'upi://pay?pa=store@bank&PA=other@bank',
      'upi://pay?pa=store@bank&p%61=other@bank',
    ].map((text): [string, string] => [text, 'not understood']),
  ];
  for (const [text, reason] of said) expect([text, why(text)]).toEqual([text, reason]);
});
it('takes the one account of the country in a label that also carries cards and other systems', () => {
  const label = sign(
    field('02', '4111111111111111') +
      field(
        '27',
        inside([
          ['00', 'SG.COM.NETS'],
          ['01', '17'],
        ]),
      ) +
      at('PayNow'),
  );
  expect(readShop(label)).toMatchObject({ scheme: 'PayNow', recipient: '200012345K' });
});
it('reads a bill that an Indonesian till made, and refuses one without its price', () => {
  const shop = field('51', field('00', 'ID.CO.QRIS.WWW') + field('02', 'ID0000000000001') + field('03', 'UMI')) + '53033605802ID5904Cafe';
  const bill = field('62', field('01', 'T1'));
  expect(readShop(sign(field('01', '12') + shop + field('54', '45000') + bill))).toMatchObject({
    scheme: 'QRIS',
    name: 'Cafe',
    recipient: 'ID0000000000001 / UMI',
    amount: '45000',
  });
  expect(readShop(sign(field('01', '12') + shop + bill))).toBeNull();
  expect(readShop(sign(field('01', '13') + shop))).toBeNull();
});
it('reads a QRIS code whose till asks for a tip or adds service, and refuses one that says it in two ways', () => {
  const [asks, adds, percent] = [field('55', '01'), field('55', '02') + field('56', '2000'), field('55', '03') + field('57', '5.5')];
  for (const tip of [asks, adds, percent])
    for (const kind of ['11', '12'])
      expect(readShop(sign(field('01', kind) + id + field('54', '45000') + tip))).toMatchObject({ scheme: 'QRIS', amount: '45000' });
  for (const bad of [
    field('55', '02'),
    field('55', '03') + field('57', '0'),
    field('56', '2000'),
    asks + field('56', '2000'),
    adds + field('57', '5'),
  ])
    expect(readShop(sign(id + bad))).toBeNull();
});
it('keeps every firm that may collect for a shop, and the number the shop has in the whole country', () => {
  const [one, two] = [field('26', account('ID.CO.ONE.WWW')), field('27', account('COM.TWO.WWW'))];
  expect(readShop(sign(one + field('27', account('ID.CO.TWO.WWW')) + id))?.recipient).toBe(
    'ID.CO.QRIS.WWW shop · ID.CO.ONE.WWW shop · ID.CO.TWO.WWW shop',
  );
  for (const bad of [one + two + id, one + field('46', account('ID.CO.TWO.WWW')) + id, one + field('27', account('ID.CO.QRIS')) + id])
    expect(readShop(sign(bad))).toBeNull();
});
it('refuses corrupt, conflicting and ambiguous quotes', () => {
  expect(readShop(sign(id).replace('360', '361'))).toBeNull();
  for (const bad of [
    id + field('54', '3.001'),
    id + field('54', '0'),
    id + '5802ID',
    id + field('55', '04'),
    id.replace('360', '986'),
    id + '5910x',
    field('27', account('SG.PAYNOW')) + id,
  ])
    expect(readShop(sign(bad))).toBeNull();
});
it('shows a UPI intent without opening links or accepting repeated values', () => {
  const upi = 'upi://pay?pa=store@bank&pn=Test%20Shop&cu=INR&am=25.01';
  expect(readShop(upi)).toEqual({
    ...plain,
    scheme: 'UPI',
    recipient: 'store@bank',
    name: 'Test Shop',
    currency: 'INR',
    amount: '25.01',
  });
  for (const invalid of [
    upi + '&am=3',
    upi + '&pa=other@bank',
    upi.replace('INR', 'USD'),
    upi.replace('25.01', '1e4'),
    upi.replace('Test', '%E2%80%AE'),
    upi.replace('upi:', 'https:'),
  ])
    expect(readShop(invalid)).toBeNull();
});
it('reads only simple, static, unambiguous merchant codes', () => {
  for (const extra of [field('59', 'Café'), field('01', '12'), field('02', 'shop'), field('62', 'other')])
    expect(readShop(sign(id + extra))).toBeNull();
  for (const extra of ['&mam=5', '&pn=%FF', '&ref=other', '&%61m=3', '&pn=+'])
    expect(readShop('upi://pay?pa=store@bank' + extra)).toBeNull();
});
it('retains the bank identifier even when names match', () => {
  for (const key of ['one@bank.example', 'two@bank.example']) {
    expect(readShop('upi://pay?pa=' + key + '&pn=Cafe')).toMatchObject({ recipient: key });
    expect(readShop(sign(field('26', field('00', 'br.gov.bcb.pix') + field('01', key)) + '53039865802BR5904Cafe'))).toMatchObject({
      recipient: key,
    });
  }
});
