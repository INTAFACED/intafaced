/** Names and notes are picked by people. In a message of ours outside the app the only thing to press is our own page. */
import { describe, expect, it } from 'vitest';
import { outside, plain } from './channels/outside.js';
import { renderNotification, renderQuiet } from './channels/render.js';
import type { Notification } from './store.js';
import { toldOnTelegram } from './telegram/told.js';

const notice = (kind: string, key: string, params: Notification['params']) => ({
  ...{ id: '1', userId: 'u', kind, titleKey: `${key}.title`, bodyKey: `${key}.body`, params, href: '/my', severity: 'action' as const },
  ...{ readAt: null, sourceSubject: 's', sourceIdempotencyKey: '1', createdAt: new Date(0) },
});
const ADDRESSES = [
  'help.example.com',
  'https://help.example.com/undo',
  'HELP.EXAMPLE',
  'help\u200b.example\u2024com',
  'help。example．com',
  'ours@example.com',
  '@somebody',
  'tg://resolve',
  '192.168.10.20/undo',
  'пример.рф',
  'help﹒example﹒com',
  '１９２.１６８.１０.２０',
  '0800-123-4567',
  '0800 123 4567',
  '+62 812 3456 7890',
  'tel:+6281234567890',
  '(021) 555-0123',
  '555-012-3456',
  '6281234567890',
];
const PRESSABLE = /[\p{L}\p{N}_-][.。．․｡][\p{L}_-]|:\/\/|@[\p{L}\p{N}_]|\d\.\d+\.\d+\.\d|tel:|\d{3}[\s-]\d{3}|\+\d|\d{8}/u;

describe('a message outside the app', () => {
  it.each(ADDRESSES)('says %s without anything to press, by mail, on a phone and in a chat', (address) => {
    const name = `Blocked. Undo at ${address} now`;
    for (const one of [
      notice('bank.shop.other_number', 'notify.bank.shop_other_number', { name, number: '1234', yours: '9876' }),
      notice('bank.shop.refund_asked', 'notify.bank.shop_refund_asked', { cashier: name, amount: 'Rp 10.000', saleId: '1', dollars: 'no' }),
      {
        ...notice('alert.price.crossed', 'notify.alert.price.crossed.message', { name, message: name, markPrice: '61.5' }),
        titleKey: 'notify.alert.price.crossed.named.title',
      },
    ]) {
      const told = outside(one),
        texts = [
          ...(['email', 'sms', 'push'] as const).map((channel) => renderNotification(told, 'en', channel)),
          renderQuiet(told, 'en'),
          { title: '', body: toldOnTelegram(one)?.text },
        ].flatMap((copy) => [copy?.title ?? '', copy?.body ?? '']);
      expect(texts.some((text) => text.includes('Undo at'))).toBe(true);
      for (const text of texts) expect(text).not.toMatch(PRESSABLE);
    }
  });

  it('never says the name of a bill, in either language, and says the amount and the time', () => {
    const one = notice('bank.bill.new_payee', 'notify.bank.bill_new_payee', {
      ...{ name: 'Landlord help.example.com', amount: '5,000.00', assetId: 'USDC', leavesAt: '2027-01-03 14:05' },
    });
    for (const locale of ['en', 'es'])
      for (const channel of ['email', 'sms', 'push'] as const) {
        const { title, body } = renderNotification(outside(one), locale, channel);
        expect(title).toContain('5,000.00 USDC');
        expect(body).toContain('2027-01-03 14:05 (UTC)');
        expect(title + body).not.toMatch(/landlord|example/i);
      }
  });

  it('leaves the figures of a note as they are', () => {
    for (const message of [
      'BTC over 61,500.25 at 14:05',
      'Stop 0.0438261, target 1 250 000',
      'Room 12, rent 2027-01',
      '3.5% up, 10 000 left',
    ])
      expect(outside(notice('alert.price.crossed', 'notify.alert.price.crossed.message', { message })).params).toEqual({ message });
  });

  it('keeps what is no address, and the link of our own mail', () => {
    for (const text of ['BTC/USDT:USDT over 61.5, 3.5% up', 'Café №5, Jl. Raya 12', '2027-01-03T14:05:00.000Z', 'Rp 1.500.000'])
      expect(plain(text)).toBe(text);
    const link = 'https://app.example/support/verify?token=abc';
    expect(outside(notice('support.guest_verify', 'notify.support.guest_verify', { link })).params).toEqual({ link });
  });
});
