import { describe, expect, it } from 'vitest';
import { formFor } from '../../base/command/deeds.ts';
import type { PersonOrder } from '../../plug/person.ts';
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
        { do: 'end key', id: 'one' },
        { do: 'end all keys' },
      ];
    for (const order of orders) expect(deedOf(formFor(order)!, null, null, null)?.order(typed)).toEqual(order);
    // a switch has no form: it is thrown where it stands
    expect(formFor({ do: 'be findable', on: false })).toBeNull();
    expect(formFor({ do: 'tell me about', id: 'orders', way: 'app', on: false })).toBeNull();
  });
});
