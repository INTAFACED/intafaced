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

describe('what we tell somebody', () => {
  // Catches: somebody with Telegram counting on it for a price alert or a sign-in, which it never sends (the review of #17654).
  it('says of each way only what it sends', () => {
    const way = (w: Way, state: Telling['ways'][number]['state']) => ({ way: w, state, to: null, words: '' });
    const none = [way('app', 'on'), way('email', 'off'), way('push', 'off'), way('sms', 'off')];
    expect(reachOf([...none, way('telegram', 'off')])).toContain('nothing reaches you: we can’t send mail');
    const chat = reachOf([...none, way('telegram', 'on')]);
    expect(chat).toContain(
      'On Telegram you hear of orders that fill, of margin use at 80% and 90%, and of your profit target for the week, and of nothing else.',
    );
    expect(chat).not.toMatch(/reaches you|nothing reaches/);
    const mail = reachOf([way('app', 'on'), way('email', 'on'), way('push', 'off'), way('telegram', 'on')]);
    expect(mail).toMatch(/reaches you by mail too\. Nothing comes on this device\. On Telegram you hear of/);
  });
});
