import { describe, expect, it } from 'vitest';
import { formFor } from '../../base/command/deeds.ts';
import type { PersonOrder, Telling, Way } from '../../plug/person.ts';
import { reachOf } from './telling.tsx';
import { deedOf } from './words.ts';

describe('the form of an order that was typed', () => {
  // Catches: a typed change to the account that opens an empty form, or one that sends another order than the one that was typed.
  it('sends that very order', () => {
    const typed = { label: 'Laptop', now: 'the old one', password: 'the new one', handle: 'quiet', reason: 'gone', after: '900' },
      orders: PersonOrder[] = [
        { do: 'prove email' },
        { do: 'add passkey', label: 'Laptop' },
        { do: 'rename passkey', id: 'key', label: 'Laptop' },
        { do: 'add authenticator' },
        { do: 'replace authenticator' },
        { do: 'new recovery codes' },
        { do: 'remove way in', id: 'authenticator' },
        { do: 'change password', now: 'the old one', next: 'the new one' },
        { do: 'renew password', next: 'the new one' },
        { do: 'set idle sign-out', seconds: 900 },
        { do: 'stop the reset' },
        { do: 'sign out' },
        { do: 'sign out the others' },
        { do: 'sign out device', id: 'one' },
        { do: 'forget device', id: 'one' },
        { do: 'that was me', id: 'one' },
        { do: 'let in', id: 'one' },
        { do: 'freeze', why: 'my own reasons' },
        { do: 'freeze', why: 'a break' },
        { do: 'someone got in' },
        { do: 'unfreeze' },
        { do: 'looked over', what: 'devices' },
        { do: 'looked over', what: 'addresses' },
        { do: 'tell of stolen money', words: 'gone' },
        { do: 'change handle', handle: 'quiet' },
        { do: 'close account' },
        { do: 'keep account' },
        { do: 'end key', id: 'one' },
        { do: 'end all keys' },
        { do: 'stop trading for me', id: 'app' },
        { do: 'stop trading for me', id: 'stops' },
        { do: 'stop trading for me', id: 'phone.2' },
      ];
    for (const order of orders) expect(deedOf(formFor(order)!, null, null, null)?.order(typed)).toEqual(order);
    // a switch has no form: it is thrown where it stands
    expect(formFor({ do: 'be findable', on: false })).toBeNull();
    expect(formFor({ do: 'tell me about', id: 'orders', way: 'app', on: false })).toBeNull();
    expect(formFor({ do: 'tell me by', way: 'push', to: 'this-device' })).toBeNull();
  });
});

// Catches: somebody who never chose a name and has to delete ours first, without a word of what a name may hold.
it('asks for a first name with an empty field and its rules, and leaves the form of a chosen one as it is', () => {
  const me = { handle: 'trader_280e612051bb', handleChanges: 3 },
    shop = deedOf({ do: 'change handle', id: 'shop' }, null, null, me),
    again = deedOf({ do: 'change handle' }, null, null, { ...me, handle: 'corner' });
  expect(shop?.title).toBe('What is your shop called?');
  expect(shop?.lead).toBe('3 to 32 letters, numbers or underscores, without spaces. You can change it 2 times later.');
  expect(shop?.fields?.[0]?.first).toBeUndefined();
  expect(shop?.order({ handle: 'corner' })).toEqual({ do: 'change handle', handle: 'corner' });
  expect([again?.title, again?.fields?.[0]?.first]).toEqual(['Take another name', 'corner']);
});
describe('what we tell somebody', () => {
  // Catches: somebody with Telegram or device push counting on it for something it never sends, such as a sign-in.
  it('says of each way only what it sends', () => {
    const way = (w: Way, state: Telling['ways'][number]['state'], here?: boolean) => ({
      way: w,
      state,
      to: null,
      words: '',
      ...(here !== undefined ? { here } : {}),
    });
    const none = [way('app', 'on'), way('email', 'off'), way('push', 'off'), way('sms', 'off')];
    expect(reachOf([...none, way('telegram', 'off')])).toContain(
      'nothing reaches you: we can’t send mail, text messages or anything to your phone',
    );
    const notYet = [way('app', 'on'), way('email', 'off'), way('push', 'not set up'), way('sms', 'off'), way('telegram', 'off')];
    const pushReady = reachOf(notYet, true);
    expect(pushReady).toContain('nothing reaches you: we can’t send mail or text messages.');
    expect(pushReady).not.toContain('anything to your phone');
    // Its switch stands right below this sentence, and only where there is one does the sentence lead to it.
    expect(pushReady).toContain('turn on alerts on this device below');
    expect(reachOf(notYet)).not.toContain('alerts on this device');
    const deviceOnly = reachOf([way('app', 'on'), way('email', 'off'), way('push', 'on', true), way('sms', 'off'), way('telegram', 'off')]);
    expect(deviceOnly).toContain('On this device you hear of a trade in danger, also with the app closed.');
    const about = (['orders', 'price_alerts'] as const).map((id) => ({
      id,
      words: '',
      can: ['push' as const],
      on: ['push' as const],
      always: false,
    }));
    const phone = [way('app', 'on'), way('push', 'on', true)];
    expect(reachOf(phone, true, about)).toContain('you hear of a trade in danger, orders that fill and your alerts,');
    expect(reachOf(phone, true, [{ ...about[0]!, on: [] }, about[1]!])).toContain('you hear of a trade in danger and your alerts,');
    expect(deviceOnly).not.toMatch(/reaches you|nothing reaches/);
    const chat = reachOf([...none, way('telegram', 'on')]);
    expect(chat).toContain(
      'On Telegram you hear of your alerts, of orders that fill, of low margin and a trade in danger, of a bill that didn’t go out and of a request on your own protected money.',
    );
    expect(chat).not.toMatch(/reaches you|nothing reaches/);
    const mail = reachOf([way('app', 'on'), way('email', 'on'), way('sms', 'off'), way('push', 'off'), way('telegram', 'on')]);
    expect(mail).toMatch(/reaches you by mail too\. Nothing comes by text message\. On Telegram you hear of/);
    const mailAndDevice = reachOf([
      way('app', 'on'),
      way('email', 'on'),
      way('sms', 'off'),
      way('push', 'on', true),
      way('telegram', 'on'),
    ]);
    expect(mailAndDevice).toMatch(
      /reaches you by mail too\. Nothing comes by text message\. On this device you hear of a trade in danger, also with the app closed\. On Telegram you hear of/,
    );
  });
});
