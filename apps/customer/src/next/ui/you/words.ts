/** What the account room says: how safe somebody is in one sentence, and the words of every change they can make. */
import type { Device, Devices, Me, PersonOrder, Security, Standing, WayIn } from '../../plug/person.ts';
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
      title: 'Your second step is being taken away',
      words: `Somebody asked for it with your password and a code from your mail. Unless you stop it, your authenticator is gone on ${dateWords(s.reset.until, { weekday: 'long', day: 'numeric', month: 'long' })} at ${timeWords(s.reset.until, { hour: '2-digit', minute: '2-digit' })}, and every device is signed out.`,
      act: { words: 'Stop it', to: { do: 'stop the reset' } },
    };
  const first = todo[0] ? { words: nameOf(todo[0], s), to: stepOf(todo[0], s) } : null;
  if (st?.is === 'frozen' && first?.to.do === 'change password')
    return {
      is: 'now',
      title: 'Your account is frozen',
      words: 'Whoever got in is out and can do nothing now. Take a new password first, then go through the rest.',
      act: first,
    };
  if (st?.is === 'frozen')
    return {
      is: 'now',
      title: 'Your account is frozen',
      words: `${limit?.words ?? ''} You can still close a trade, take back an order and be paid.`.trim(),
      act: { words: 'Open it again', to: { do: 'unfreeze' } },
    };
  if (todo.length)
    return {
      is: 'now',
      title: todo.length === 1 ? 'One thing left to look at' : `${todo.length} things left to look at`,
      words: 'You said that somebody got in. Go through these one by one, then it is yours alone again.',
      act: first,
    };
  if (st?.closing)
    return {
      is: 'now',
      title: `Your account closes on ${dateWords(st.closing.on, { weekday: 'long', day: 'numeric', month: 'long' })}`,
      words: 'Until then everything works. If a trade, an order or a plan is still open on that day, it stays open.',
      act: { words: 'Keep my account', to: { do: 'keep account' } },
    };
  if (unseen) return { is: 'now', title: 'Somebody new signed in. Was it you?', words: '', act: null, device: unseen };
  if (mail && !mail.proved)
    return {
      is: 'open',
      title: 'Confirm your mail address',
      words: 'New orders wait until you do. We send you 6 digits, and you type them here.',
      act: { words: 'Send me the code', to: { do: 'prove email' } },
    };
  if (second) {
    const it = second === 'passkey' ? 'your passkey' : has('passkey') ? 'your authenticator or a passkey' : 'your authenticator';
    return {
      is: 'shut',
      title: 'Only you get in',
      words: `Every new sign-in asks for ${it}. Your mail or your password alone opens nothing.${next ? ` ${next.why}` : ''}`,
      act: next ? { words: next.words, to: { do: next.order } } : null,
    };
  }
  const key = has('passkey');
  return {
    is: 'open',
    title: has('mailed code') ? 'Whoever reads your mail gets in' : 'Whoever knows your password gets in',
    words: has('mailed code')
      ? key
        ? 'A code to your mail is enough, and nobody asks for your passkey. One press changes that.'
        : 'A code to your mail is enough, without your password. A passkey on this device closes that in a minute.'
      : 'Nothing else is asked. A passkey on this device closes that in a minute.',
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

export function deedOf(act: Act, s: Security | null, d: Devices | null, handle: string | null): Deed | null {
  const id = act.id ?? '',
    way = s?.ways.find((w) => w.id === id),
    device = d?.list.find((x) => x.id === id),
    here = d?.list.find((x) => x.here && x.signedIn);
  switch (act.do) {
    case 'prove email':
      return one('Confirm your mail address', 'Send me the code', () => ({ do: 'prove email' }), {
        lead: 'With the code we know that the address is yours. Until then new orders wait.',
        asks: true,
      });
    case 'renew password':
      return one('Take a new password', 'Send me a code', (v) => ({ do: 'renew password', next: v['password'] ?? '' }), {
        lead: 'We send a code to your mail. Only a password set that way opens your account again, so that nobody can do it who knows the old one.',
        fields: [{ id: 'password', label: 'The new one', kind: 'password new', hint: '12 characters or more' }],
        leaves: 'sign in',
      });
    case 'add passkey':
      return one('Add a passkey', 'Make my passkey', (v) => ({ do: 'add passkey', label: v['label'] ?? '' }), {
        lead: 'Your fingerprint, your face or this device’s own code. It never leaves the device, so nobody can guess it, read it or trick it out of you.',
        fields: [{ id: 'label', label: 'Call it', first: here?.name ?? '', hint: 'My laptop' }],
        ...(s && !secondOf(s) ? { next: { words: 'Now ask for it at every sign-in', to: { do: 'ask for my passkey' as const } } } : {}),
      });
    case 'ask for my passkey': {
      const on = !s?.asksForPasskey;
      return one(
        on ? 'Ask for it at every sign-in' : 'Stop asking for it',
        on ? 'Turn it on' : 'Hold to stop it',
        () => ({ do: 'ask for my passkey', on }),
        {
          lead: on
            ? 'From then on your mail or your password alone opens nothing.'
            : 'Then a code to your mail or your password is enough to get in again.',
          asks: true,
          ...(on ? {} : { grave: true as const }),
        },
      );
    }
    case 'rename passkey':
      return one('Give it another name', 'Call it that', (v) => ({ do: 'rename passkey', id, label: v['label'] ?? '' }), {
        fields: [{ id: 'label', label: 'Name', first: way?.words ?? '' }],
      });
    case 'add authenticator':
      return one('Add an authenticator', 'Go on', () => ({ do: 'add authenticator' }), {
        lead: 'An app on your phone that shows 6 new digits every half minute. Every sign-in then asks for them.',
        asks: true,
      });
    case 'replace authenticator':
      return one('Change your authenticator', 'Go on', () => ({ do: 'replace authenticator' }), {
        lead: 'For a new phone. The old one stops working, you get new recovery codes, and your other devices are signed out.',
        asks: true,
      });
    case 'new recovery codes':
      return one('Make new recovery codes', 'Go on', () => ({ do: 'new recovery codes' }), {
        lead: 'Each one gets you in once when your phone is gone. You see the new ones here, one time only.',
        asks: true,
      });
    case 'remove way in':
      return one(
        way ? `Take away ${way.kind === 'authenticator' ? 'your authenticator' : way.words}` : 'Remove a sign-in method',
        'Hold to take it away',
        () => ({ do: 'remove way in', id }),
        {
          asks: true,
          grave: true,
        },
      );
    case 'change password':
      return one('Take a new password', 'Change it', (v) => ({ do: 'change password', now: v['now'] ?? '', next: v['password'] ?? '' }), {
        fields: [
          { id: 'now', label: 'The one you have', kind: 'password now' },
          { id: 'password', label: 'The new one', kind: 'password new', hint: '12 characters or more' },
        ],
      });
    case 'set idle sign-out':
      return one('Sign me out by itself', 'Set it', (v) => ({ do: 'set idle sign-out', seconds: v['after'] ? Number(v['after']) : null }), {
        lead: 'After so long without a touch, a device has to sign in again.',
      });
    case 'stop the reset':
      return one('Stop the reset', 'Stop it', () => ({ do: 'stop the reset' }), {
        lead: 'Your second step stays as it is. If it wasn’t you who asked, somebody knows your password: take a new one right after.',
        always: true,
        next: { words: 'Take a new password', to: { do: 'change password' } },
      });
    case 'sign out':
      return one('Sign out here', 'Sign out', () => ({ do: 'sign out' }), { leaves: 'home', always: true });
    case 'sign out the others':
      return one('Sign out everywhere else', 'Sign them out', () => ({ do: 'sign out the others' }), {
        lead: 'Only this device stays in. Each of the others has to sign in again.',
        always: true,
        next: { words: 'Take a new password too', to: { do: 'change password' } },
      });
    case 'sign out device':
      return one(`Sign out ${device?.name ?? 'it'}`, 'Sign it out', () => ({ do: 'sign out device', id }));
    case 'forget device':
      return one('That wasn’t you', 'Throw it out', () => ({ do: 'forget device', id }), {
        lead: `${device?.name ?? 'That device'} is signed out and forgotten. It can’t come back with only a password.`,
        asks: true,
        next: { words: 'Take a new password too', to: { do: 'change password' } },
      });
    case 'that was me':
      return one('That was you', 'Yes, that was me', () => ({ do: 'that was me', id }));
    case 'let in':
      return one('Let that device in', 'Let it in', () => ({ do: 'let in', id }), {
        lead: 'Only if you are holding it in your hand right now.',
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
      return one('Somebody got into my account', 'Hold to throw them out', () => ({ do: 'someone got in' }), {
        lead: 'We freeze everything now. When you sign in again, we go through it with you, one thing at a time.',
        leaves: 'sign in',
        asks: true,
        grave: true,
        always: true,
      });
    case 'unfreeze':
    case 'ask to unfreeze':
      return one('Open it again', 'Open it', () => ({ do: 'unfreeze' }), {
        lead: 'Trading, moving money and changes work again. The keys that ended stay ended.',
      });
    case 'looked over':
      return one(id === 'addresses' ? 'I looked over my addresses' : 'I looked over my devices', 'Yes, all of them are mine', () => ({
        do: 'looked over',
        what: id === 'addresses' ? 'addresses' : 'devices',
      }));
    case 'tell of stolen money':
      return one('Tell us what is missing', 'Send it to us', (v) => ({ do: 'tell of stolen money', words: v['reason'] ?? '' }), {
        lead: 'What went, when, and where to, as far as you know. A person here reads it.',
        fields: [{ id: 'reason', label: 'What happened', kind: 'long' }],
      });
    case 'change handle':
      return one('Take another name', 'Take it', (v) => ({ do: 'change handle', handle: v['handle'] ?? '' }), {
        fields: [{ id: 'handle', label: 'Others see', first: handle ?? '' }],
      });
    case 'close account':
      return one('Close your account', 'Hold to close it', () => ({ do: 'close account' }), { asks: true, grave: true });
    case 'keep account':
      return one('Keep your account', 'Keep it', () => ({ do: 'keep account' }), {
        lead: 'It stays as it is, with everything in it. You can still close it another day.',
        asks: true,
      });
    case 'end key':
      return one('End this key', 'Hold to end it', () => ({ do: 'end key', id }), {
        grave: true,
        next: { words: 'Look at the others', to: { do: 'keys' } },
      });
    case 'stop trading for me':
      return one(
        id === 'stops'
          ? 'Take back the permission for auto-sell and targets'
          : id === 'app'
            ? 'Take this device’s permission back'
            : 'Take the other device’s permission back',
        'Hold to take it back',
        () => ({ do: 'stop trading for me', id }),
        {
          lead: 'Your wallet signs it, as it did when you allowed it.',
          grave: true,
          next: { words: 'Look at the others', to: { do: 'keys' } },
        },
      );
    case 'end all keys':
      return one('End every key', 'Hold to end them all', () => ({ do: 'end all keys' }), { grave: true });
    default:
      return null;
  }
}
/** The words over a page beside the room, and on the way back to it. */
export function titleOfAct(act: Act | undefined, security: Security | null): string {
  if (!act) return 'Your account';
  if (act.do === 'news') return 'What happened';
  if (act.do === 'way') return 'How you get in';
  if (act.do === 'keys') return 'Who may act for you';
  if (act.do === 'telling') return 'What we tell you';
  if (act.do === 'letters') return 'Write to us';
  if (act.do === 'letter') return 'Your letter';
  if (act.do === 'dollars') return 'The money here';
  if (act.do === 'protect') return 'Protect your money';
  if (act.do === 'kept money') return 'Protected money';
  if (act.do === 'help friend') return 'A friend asks you';
  if (act.do === 'helped') return 'People you help';
  if (act.do === 'hand over') return 'Your new phone';
  if (act.do === 'key lost') return 'I lost my main key';
  if (act.do === 'key taken') return 'Somebody else has my main key';
  return deedOf(act, security, null, null)?.title ?? 'Your account';
}
