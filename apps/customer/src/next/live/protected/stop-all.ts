/**
 * The one stop, as far as it reaches protected money. A freeze is ours, and the network knows nothing of it: whoever has an everyday wallet pays on without
 * us. So the press that freezes also signs the contract's own stop, for each account that this device can stop.
 *
 * The freeze waits for that, because it signs this very device out. It never waits long, and whatever becomes of this, it goes.
 */
import { sleep } from '@intafaced/contracts/sleep';
import { cmp } from '../../base/dec';
import { running, stopsWith, toStop } from '../../base/protected-said';
import type { Known, Live } from '../../plug';
import type { Account, Protected } from '../../plug/protected';

/** So long the freeze waits for somebody's face and for the network, and not a moment longer. */
export const MOST_MS = 12_000;
/** What this page stopped just now is stopped, whatever an older answer still says. */
const JUST_MS = 60_000;

export interface StopsToo {
  /** What the press does there, before it. */
  says(): readonly string[];
  /** Does it. What came of it, for a person. Null: there was nothing to stop. */
  run(): Promise<string | null>;
}
type Part = Pick<Protected, 'here' | 'offer' | 'accounts' | 'review' | 'send' | 'out'>;
/** Which accounts there are. `loading` and `unread`: nobody knows yet, or nobody could say, and neither is "none". */
type Read = readonly Account[] | 'loading' | 'unread';
const readOf = <T>(now: Known<T>): { readonly value: T } | 'loading' | 'unread' =>
  'value' in now ? now : now.is === 'loading' ? 'loading' : 'unread';

/** Friends are at it: nothing leaves by any key meanwhile, and the main key's own stop would end that, for weeks. So no freeze touches it. */
const isClaimed = (one: Account): boolean => one.next?.by === 'guardians';
const isNearlyEmpty = (one: Account): boolean =>
  (one.everyday !== null || running(one).length > 0) && one.inside !== null && cmp(one.inside, '0.01') < 0;

export function stopsToo(part: Part, most = MOST_MS): StopsToo {
  /** In a block, and when. */
  const done = new Map<string, number>(),
    /** The network has it, and nobody has seen yet what became of it. */
    out = new Map<string, Promise<boolean>>();
  const isDone = (address: string): boolean => Date.now() - (done.get(address) ?? -JUST_MS) < JUST_MS;
  const read = (): Read => {
    const here = readOf(part.here.read());
    if (typeof here === 'string') return here;
    if (!here.value) return [];
    const all = readOf(part.accounts.read());
    return typeof all === 'string' ? all : all.value;
  };
  const sorted = (all: readonly Account[]) => {
    const offer = readOf(part.offer.read()),
      onlySigns = typeof offer !== 'string' && offer.value.onlySigns === true,
      claimed = all.filter(isClaimed),
      left = all.filter((one) => toStop(one) && !isClaimed(one) && !isDone(one.address)),
      mine = left.filter((one) => stopsWith(one, onlySigns) !== null);
    return {
      claimed,
      mine,
      others: left.filter((one) => !mine.includes(one)),
      done: all.filter((one) => isDone(one.address)),
      empty: all.filter((one) => isNearlyEmpty(one) && !isClaimed(one) && !isDone(one.address)),
      key: mine.some((one) => stopsWith(one, onlySigns) === 'main key'),
    };
  };
  /** Somebody has to watch it, or nobody asks for it. */
  async function readBy(end: Promise<unknown>): Promise<Read> {
    let now = read();
    if (now !== 'loading') return now;
    let tell = (): void => undefined;
    const came = new Promise<void>((resolve) => void (tell = resolve)),
      look = (): void => {
        now = read();
        if (now !== 'loading') tell();
      },
      watched: readonly Pick<Live<unknown>, 'watch'>[] = [part.here, part.accounts, part.offer],
      stops = watched.map((one) => one.watch(look));
    look();
    await Promise.race([came, end]);
    for (const stop of stops) stop();
    return now;
  }
  /** Comes back as soon as the network has it, or it surely didn't go. What became of it is noted whenever it is known, also after the freeze went. */
  async function stop(account: string): Promise<void> {
    // Pressed again while the first one is still on its way: nobody is asked for a second face.
    if (out.has(account)) return;
    const reviewed = await part.review({ do: 'stop all', account });
    if ('refused' in reviewed) return;
    const ended = part.send(reviewed).then(
      ({ result }) => result === 'done',
      () => false,
    );
    let isOver = false;
    void ended.then((went) => {
      isOver = true;
      out.delete(account);
      if (went) done.set(account, Date.now());
    });
    // Over already, whichever way: it isn't on its way any more, and what came of it is noted.
    if ((await part.out(reviewed)) && !isOver) out.set(account, ended);
    else await ended;
  }
  return {
    says() {
      const now = read();
      if (now === 'loading') return ['If you have protected money, this stops it on the network too, where this device has a key for it.'];
      if (now === 'unread') return [`${UNREAD} Our app takes nothing out of it, but whoever has its everyday wallet can go past our app.`];
      const { claimed, mine, others, done, empty, key } = sorted(now);
      return [
        ...(done.length ? ['Protected money is stopped on the network already.'] : []),
        ...(mine.length
          ? [
              `Protected money stops on the network too: the everyday wallet, every allowance and everything pending.${key ? ' Your main key signs it, so this device asks for your face, finger or code.' : ''} Only your main key names a wallet for it again.`,
            ]
          : []),
        ...(others.length
          ? [
              'Protected money can’t be stopped on the network from here: neither its main key nor its everyday wallet is open on this device. Our app takes nothing out of it, but whoever has one of them can go past our app. Stop it on the device that holds the key.',
            ]
          : []),
        ...(claimed.length ? [CLAIMED] : []),
        ...(empty.length
          ? [
              'Protected money with nothing in it isn’t stopped: its everyday wallet and its allowances can take what comes in later. End them there.',
            ]
          : []),
      ];
    },
    async run() {
      const end = sleep(most),
        now = await readBy(end);
      if (typeof now === 'string') return `${UNREAD} ${LATER}`;
      const { claimed, mine, others, done: before } = sorted(now),
        work = async (): Promise<void> => {
          // One after the other: a device asks for one face at a time.
          for (const { address } of mine) await stop(address).catch(() => undefined);
          await Promise.all(mine.map(({ address }) => out.get(address)));
        };
      await Promise.race([work(), end]);
      // What came of the last one is noted right behind its answer.
      await Promise.resolve();
      const words =
        others.length || mine.some(({ address }) => !isDone(address) && !out.has(address))
          ? NOT_STOPPED
          : mine.some(({ address }) => !isDone(address))
            ? OUT
            : mine.length || before.length
              ? STOPPED
              : null;
      return [words, claimed.length ? CLAIMED : null].filter((one) => one !== null).join(' ') || null;
    },
  };
}
const STOPPED = 'Your protected money is stopped on the network too.';
const OUT = 'The network has the stop for your protected money too, but it isn’t through yet. Look there that it went through.';
const LATER = 'Once you are signed in, open it and press “Stop everything”, on the device that holds its main key.';
const NOT_STOPPED = `Your protected money isn’t surely stopped on the network. ${LATER}`;
const UNREAD = 'We couldn’t look whether you have protected money.';
const CLAIMED = 'Your friends’ claim on your protected money goes on, and nothing leaves it meanwhile.';
