/** What the account room says: how safe somebody is in one sentence, and the words of every change they can make. */
import type { Device, Devices, Me, PersonOrder, Security, Standing, WayIn } from '../../plug/person.ts';
import { ENGLISH, type Speech } from '../../speech/speech.ts';
import { dateWords, timeWords } from '../columns/locale.ts';
import type { Act } from '../columns/trail.ts';

// ---------------------------------------------------------------- how safe

export interface Safe {
  /** `shut`: only they get in. `open`: something else is enough. `now`: they are needed. */
  is: 'shut' | 'open' | 'now';
  title: string;
  words: string;
  act: { words: string; to: Act } | null;
  /** The device this is about, when it asks "was it you". */ device?: Device;
}
export const secondOf = (s: Security): 'passkey' | 'authenticator' | null =>
  s.ways.some((w) => w.kind === 'authenticator') ? 'authenticator' : s.asksForPasskey ? 'passkey' : null;

const secondWay = (s: Security | null): 'replace authenticator' | 'add authenticator' | 'add passkey' =>
  s?.ways.some((w) => w.kind === 'authenticator')
    ? 'replace authenticator'
    : s?.ways.some((w) => w.kind === 'passkey')
      ? 'add authenticator'
      : 'add passkey';
type Todo = NonNullable<Standing['brokenInto']>['todo'][number];
/** Where one step after "somebody got in" is done. Whoever has a second step gives it a new key: a thief may have seen the old one. */
export const stepOf = ({ what }: Todo, s: Security | null): Act =>
  what === 'password'
    ? { do: 'change password' }
    : what === 'second step'
      ? { do: secondWay(s) }
      : what === 'keys'
        ? { do: 'keys' }
        : { do: 'looked over', id: what };
/** Somebody got in, and not every step after it is done yet. Once they are, the account looks as it always does, and a new break-in can be told. */
export const midway = (st: Standing | null | undefined): boolean => !!st?.brokenInto?.todo.some((t) => !t.done);
export const nameOf = (t: Todo, s: Security | null): string =>
  t.what !== 'second step'
    ? t.words
    : { 'replace authenticator': 'Give your authenticator a new key', 'add authenticator': 'Add an authenticator', 'add passkey': t.words }[
        secondWay(s)
      ];

export function safeOf(s: Security, st: Standing | null, d: Devices | null, mail: Me['email'] = null): Safe {
  const second = secondOf(s),
    has = (kind: WayIn['kind']): boolean => s.ways.some((w) => w.kind === kind),
    limit = st?.limits[0],
    todo = st?.brokenInto?.todo.filter((x) => !x.done) ?? [],
    unseen = d?.list.find((x) => x.unseen),
    next = s.open[0];
  if (s.reset)
    return {
      is: 'now',
      title: 'Your authenticator is being removed',
      words: `Someone requested a reset with your password and an email code. Unless you cancel, we’ll remove your authenticator on ${dateWords(s.reset.until, { weekday: 'long', day: 'numeric', month: 'long' })} at ${timeWords(s.reset.until, { hour: '2-digit', minute: '2-digit' })}, and sign out every device.`,
      act: { words: 'Stop it', to: { do: 'stop the reset' } },
    };
  const first = todo[0] ? { words: nameOf(todo[0], s), to: stepOf(todo[0], s) } : null;
  if (st?.is === 'frozen' && first?.to.do === 'change password')
    return {
      is: 'now',
      title: 'Your account is frozen',
      words: 'All devices were signed out. Change your password first, then finish the security checks.',
      act: first,
    };
  if (st?.is === 'frozen')
    return {
      is: 'now',
      title: 'Your account is frozen',
      words: `${limit?.words ?? ''} You can still close positions, cancel orders and receive payments.`.trim(),
      act: { words: 'Unfreeze account', to: { do: 'unfreeze' } },
    };
  if (todo.length)
    return {
      is: 'now',
      title: todo.length === 1 ? 'One check left' : `${todo.length} checks left`,
      words: 'You reported unauthorized access. Complete each security check.',
      act: first,
    };
  if (st?.closing)
    return {
      is: 'now',
      title: `Your account closes on ${dateWords(st.closing.on, { weekday: 'long', day: 'numeric', month: 'long' })}`,
      words: 'Until then everything works. If a trade, order or plan is still open that day, the account stays open.',
      act: { words: 'Keep my account', to: { do: 'keep account' } },
    };
  if (unseen) return { is: 'now', title: 'New sign-in. Was it you?', words: '', act: null, device: unseen };
  if (mail && !mail.proved)
    return {
      is: 'open',
      title: 'Confirm your email',
      words: 'No new orders until then. We email you a 6-digit code.',
      act: { words: 'Send code', to: { do: 'prove email' } },
    };
  if (second) {
    const it = second === 'passkey' ? 'your passkey' : has('passkey') ? 'your authenticator or a passkey' : 'your authenticator';
    return {
      is: 'shut',
      title: 'Two-step sign-in is on',
      words: `Every new sign-in asks for ${it}. Your email or password alone isn’t enough.${next ? ` ${next.why}` : ''}`,
      act: next ? { words: next.words, to: { do: next.order } } : null,
    };
  }
  const key = has('passkey');
  return {
    is: 'open',
    title: has('mailed code') ? 'Email alone can grant access' : 'Password-only sign-in',
    words: has('mailed code')
      ? key
        ? 'An email code is enough, without your passkey. Change that in one press.'
        : 'An email code is enough to sign in. Add a passkey to require another step.'
      : 'Your password alone is enough. Add a passkey to require another step.',
    act: key
      ? { words: 'Ask for my passkey every time', to: { do: 'ask for my passkey' } }
      : { words: 'Add a passkey', to: { do: 'add passkey' } },
  };
}

// ---------------------------------------------------------------- the changes

export interface Field {
  id: string;
  label: string;
  kind?: 'password now' | 'password new' | 'long';
  first?: string;
  hint?: string;
}
export interface Deed {
  title: string;
  lead?: string;
  fields?: readonly Field[];
  /** The word on the press, or "Hold to …" where it is held. */ go: string;
  /** Asks for the proof at once: there is nothing to say before it. */ asks?: true;
  /** It can't be taken back with a press, so it is held. */ grave?: true;
  /** Never waits for what couldn't be read: it has to work on a bad day. */ always?: true;
  /** It ends the sign-in on this device too: where the browser goes then, to sign in again or to the first page. */
  leaves?: 'sign in' | 'home';
  order(v: Readonly<Record<string, string>>): PersonOrder;
  /** What is offered once it is done. */ next?: { words: string; to: Act };
}
const one = (title: string, go: string, order: Deed['order'], more: Partial<Deed> = {}): Deed => ({ title, go, order, ...more });

/** The freeze that adding a passkey was opened from, by the `id` it was opened with. Null: it was opened by itself. */
export const freezeBehind = ({ do: what, id }: Act): Act | null =>
  what !== 'add passkey' || !id ? null : id === 'someone got in' ? { do: id } : { do: 'freeze', id };
/** Adding a passkey from there. */
export const passkeyBefore = (order: PersonOrder): Act => ({ do: 'add passkey', id: order.do === 'freeze' ? order.why : 'someone got in' });
/** Somebody who opened a till and has no name yet. */
export const fromTill = (act: Act): boolean => act.do === 'change handle' && act.id === 'shop';
/** How often the name can still change once this one is taken. Nothing while nobody knows. */
const changesAfter = (left: number | null, { say }: Speech): string =>
  // Many is nothing to weigh.
  left === null || left < 1 || left > 6
    ? ''
    : left === 1
      ? ` ${say('You can’t change it later.')}`
      : ` ${left === 2 ? say('You can change it once later.') : say('You can change it {n} times later.', { n: left - 1 })}`;
/** `speech`: a shop is named in the language of its till, and everything else about an account is said in English. */
export function deedOf(
  act: Act,
  s: Security | null,
  d: Devices | null,
  me: Pick<Me, 'handle' | 'handleChanges'> | null,
  speech: Speech = ENGLISH,
): Deed | null {
  const { say } = speech;
  const id = act.id ?? '',
    way = s?.ways.find((w) => w.id === id),
    device = d?.list.find((x) => x.id === id),
    here = d?.list.find((x) => x.here && x.signedIn),
    behind = freezeBehind(act);
  switch (act.do) {
    case 'prove email':
      return one('Confirm your email', 'Send code', () => ({ do: 'prove email' }), {
        lead: 'Verify your email to place new orders.',
        asks: true,
      });
    case 'renew password': {
      const none = !!s && !s.ways.some(({ kind }) => kind === 'password');
      return one(
        none ? 'Choose a password' : 'Change password',
        'Send code',
        (v) => ({ do: 'renew password', next: v['password'] ?? '' }),
        {
          lead: none
            ? 'Confirm it with the code we email you. It signs out every device.'
            : 'Confirm the change with the code we email you. Your old password won’t restore access.',
          fields: [{ id: 'password', label: 'New password', kind: 'password new', hint: '12 characters or more' }],
          leaves: 'sign in',
        },
      );
    }
    case 'add passkey':
      return one('Add a passkey', 'Make my passkey', (v) => ({ do: 'add passkey', label: v['label'] ?? '' }), {
        lead: 'Your fingerprint, face or device passcode. It never leaves the device and can’t be guessed or phished.',
        fields: [{ id: 'label', label: 'Call it', first: here?.name ?? '', hint: 'My laptop' }],
        ...(behind
          ? { next: { words: 'Back to the freeze', to: behind } }
          : s && !secondOf(s)
            ? { next: { words: 'Now ask for it at every sign-in', to: { do: 'ask for my passkey' as const } } }
            : {}),
      });
    case 'ask for my passkey': {
      const on = !s?.asksForPasskey;
      return one(
        on ? 'Ask for it at every sign-in' : 'Stop asking for it',
        on ? 'Turn it on' : 'Hold to stop it',
        () => ({ do: 'ask for my passkey', on }),
        {
          lead: on ? 'Your email or password alone is then no longer enough.' : 'An email code or your password is then enough to sign in.',
          asks: true,
          ...(on ? {} : { grave: true as const }),
        },
      );
    }
    case 'rename passkey':
      return one('Rename passkey', 'Call it that', (v) => ({ do: 'rename passkey', id, label: v['label'] ?? '' }), {
        fields: [{ id: 'label', label: 'Name', first: way?.words ?? '' }],
      });
    case 'add authenticator':
      return one('Add an authenticator', 'Go on', () => ({ do: 'add authenticator' }), {
        lead: 'An app on your phone with a new 6-digit code every 30 seconds. Every sign-in then asks for it.',
        asks: true,
      });
    case 'replace authenticator':
      return one('Change your authenticator', 'Go on', () => ({ do: 'replace authenticator' }), {
        lead: 'Your old authenticator will stop working. You’ll get new recovery codes and sign out on other devices.',
        asks: true,
      });
    case 'new recovery codes':
      return one('Create new recovery codes', 'Go on', () => ({ do: 'new recovery codes' }), {
        lead: 'Save these recovery codes now. Each works once and won’t be shown again.',
        asks: true,
      });
    case 'remove way in':
      return one(
        way ? `Remove ${way.kind === 'authenticator' ? 'your authenticator' : way.words}` : 'Remove a sign-in method',
        'Hold to remove',
        () => ({ do: 'remove way in', id }),
        {
          asks: true,
          grave: true,
        },
      );
    case 'change password':
      return one('Change password', 'Save password', (v) => ({ do: 'change password', now: v['now'] ?? '', next: v['password'] ?? '' }), {
        fields: [
          { id: 'now', label: 'Current password', kind: 'password now' },
          { id: 'password', label: 'New password', kind: 'password new', hint: '12 characters or more' },
        ],
      });
    case 'set idle sign-out':
      return one('Auto sign-out', 'Set it', (v) => ({ do: 'set idle sign-out', seconds: v['after'] ? Number(v['after']) : null }), {
        lead: 'A device signs out after this long without activity.',
      });
    case 'stop the reset':
      return one('Stop the reset', 'Stop it', () => ({ do: 'stop the reset' }), {
        lead: 'Your sign-in method won’t change. If you didn’t request this reset, someone knows your password. Change it now.',
        always: true,
        next: { words: 'Change password', to: { do: 'change password' } },
      });
    case 'sign out':
      return one('Sign out here', 'Sign out', () => ({ do: 'sign out' }), { leaves: 'home', always: true });
    case 'sign out the others':
      return one('Sign out everywhere else', 'Sign them out', () => ({ do: 'sign out the others' }), {
        lead: 'Only this device stays signed in.',
        always: true,
        next: { words: 'Change password', to: { do: 'change password' } },
      });
    case 'sign out device':
      return one(`Sign out ${device?.name ?? 'it'}`, 'Sign it out', () => ({ do: 'sign out device', id }));
    case 'forget device':
      return one('That wasn’t you', 'Throw it out', () => ({ do: 'forget device', id }), {
        lead: `${device?.name ?? 'That device'} is signed out and no longer trusted. A password alone can’t sign it in again.`,
        asks: true,
        next: { words: 'Change password', to: { do: 'change password' } },
      });
    case 'that was me':
      return one('That was you', 'Yes, that was me', () => ({ do: 'that was me', id }));
    case 'let in':
      return one('Approve device', 'Approve sign-in', () => ({ do: 'let in', id }), {
        lead: 'Approve only if you have the device with you and started this sign-in.',
        asks: true,
      });
    case 'freeze': {
      const why = id === 'a break' || id === 'someone got in' ? id : 'my own reasons';
      return one(why === 'a break' ? 'Take a break' : 'Freeze everything', 'Hold to freeze', () => ({ do: 'freeze', why }), {
        leaves: 'sign in',
        asks: true,
        grave: true,
        always: true,
      });
    }
    case 'someone got in':
      return one('Unauthorized account access', 'Hold to freeze account', () => ({ do: 'someone got in' }), {
        lead: 'This freezes your account and signs out every device. Sign in again to review access.',
        leaves: 'sign in',
        asks: true,
        grave: true,
        always: true,
      });
    case 'unfreeze':
    case 'ask to unfreeze':
      return one('Unfreeze account', 'Unfreeze account', () => ({ do: 'unfreeze' }), {
        lead: 'Trading, transfers and account changes resume. Revoked keys stay revoked.',
      });
    case 'ask to unlock':
      return one('Unlock sign-in changes', 'Go on', () => ({ do: 'ask to unlock' }), {
        lead: 'Confirm that it’s you, and the wait begins. You see when the lock ends. Until then no sign-in change goes through.',
      });
    case 'looked over':
      return one(id === 'addresses' ? 'I checked my addresses' : 'I checked my devices', 'Yes, all of them are mine', () => ({
        do: 'looked over',
        what: id === 'addresses' ? 'addresses' : 'devices',
      }));
    case 'tell of stolen money':
      return one('Report missing funds', 'Send report', (v) => ({ do: 'tell of stolen money', words: v['reason'] ?? '' }), {
        lead: 'Include the amount, time and destination if you know them.',
        fields: [{ id: 'reason', label: 'What happened', kind: 'long' }],
      });
    case 'change handle': {
      const order: Deed['order'] = (v) => ({ do: 'change handle', handle: v['handle'] ?? '' });
      // Whoever never chose one has nothing to take another one for, and nothing of ours to delete first.
      if (id === 'shop' || id === 'first')
        return one(say(fromTill(act) ? 'Shop name' : 'Choose a name'), say('Take it'), order, {
          lead: `${say('3 to 32 letters, numbers or underscores, without spaces.')}${changesAfter(me?.handleChanges ?? null, speech)}`,
          fields: [{ id: 'handle', label: fromTill(act) ? say('Customers see') : 'Others see' }],
        });
      return one('Change name', 'Take it', order, { fields: [{ id: 'handle', label: 'Others see', first: me?.handle ?? '' }] });
    }
    case 'close account':
      return one('Close your account', 'Hold to close it', () => ({ do: 'close account' }), { asks: true, grave: true });
    case 'keep account':
      return one('Keep your account', 'Keep it', () => ({ do: 'keep account' }), {
        lead: 'Nothing changes. You can still close it later.',
        asks: true,
      });
    case 'make key':
      return one('Make a key for a program', 'Make the key', (v) => ({ do: 'make key', name: v['name'] ?? '' }), {
        lead: 'The program can read your trades, orders and balances for 90 days. It can’t trade, move money or change anything.',
        fields: [{ id: 'name', label: 'Which program', hint: 'My spreadsheet' }],
        next: { words: 'See your keys', to: { do: 'keys' } },
      });
    case 'end key':
      return one('End this key', 'Hold to end it', () => ({ do: 'end key', id }), {
        grave: true,
        next: { words: 'Check the others', to: { do: 'keys' } },
      });
    case 'stop trading for me':
      return one(
        id === 'stops'
          ? 'Revoke the permission for stop losses and take profits'
          : id === 'app'
            ? 'Revoke this device’s permission'
            : id.startsWith('0x')
              ? 'Revoke the program’s permission'
              : 'Revoke the other device’s permission',
        'Hold to revoke',
        () => ({ do: 'stop trading for me', id }),
        {
          lead: 'Your wallet signs this.',
          grave: true,
          next: { words: 'Check the others', to: { do: 'keys' } },
        },
      );
    case 'end all keys':
      return one('End every key', 'Hold to end them all', () => ({ do: 'end all keys' }), { grave: true });
    default:
      return null;
  }
}
/** The words over a page beside the room, and on the way back to it. */
export function titleOfAct(act: Act | undefined, security: Security | null, speech: Speech = ENGLISH): string {
  if (!act) return 'Your account';
  if (act.do === 'news') return 'What happened';
  if (act.do === 'way') return 'Sign-in methods';
  if (act.do === 'keys') return 'Who may act for you';
  if (act.do === 'telling') return 'Notifications';
  if (act.do === 'letters') return 'Write to us';
  if (act.do === 'letter') return 'Your letter';
  if (act.do === 'dollars') return 'The money here';
  if (act.do === 'invite') return 'Bring a friend';
  if (act.do === 'my data') return 'Download my data';
  if (act.do === 'protect') return 'Protect your money';
  if (act.do === 'kept money') return 'Protected money';
  if (act.do === 'help friend') return 'A friend asks you';
  if (act.do === 'helped') return 'People you help';
  if (act.do === 'hand over') return 'Your new phone';
  if (act.do === 'key lost') return 'I lost my main key';
  if (act.do === 'key taken') return 'Somebody else has my main key';
  return deedOf(act, security, null, null, speech)?.title ?? 'Your account';
}
