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
import type { Account, Protected, ProtectedOrder } from '../../plug/protected';

/** So long the freeze waits for somebody's face and for the network, and not a moment longer. */
export const MOST_MS = 12_000;
/** So long an answer from before the stop may still stand here. Only a later one says whether anybody was named since. */
const JUST_MS = 60_000;

export interface StopsToo {
  /** What the press does there, before it. */
  says(): readonly string[];
  /** Does it. What came of it, for a person. Null: there was nothing to stop. */
  run(): Promise<string | null>;
}
type Part = Pick<Protected, 'here' | 'offer' | 'accounts' | 'again' | 'review' | 'send' | 'out'>;
/** Which accounts there are. `loading` and `unread`: nobody knows yet, or nobody could say, and neither is "none". */
type Read = readonly Account[] | 'loading' | 'unread';
const readOf = <T>(now: Known<T>): { readonly value: T } | 'loading' | 'unread' =>
  'value' in now ? now : now.is === 'loading' ? 'loading' : 'unread';

/** Friends are at it: nothing leaves by any key meanwhile, and the main key's own stop would end that, for weeks. So no freeze touches it. */
const isClaimed = (one: Account): boolean => one.next?.by === 'guardians';
const isNearlyEmpty = (one: Account): boolean =>
  (one.everyday !== null || running(one).length > 0) && one.inside !== null && cmp(one.inside, '0.01') < 0;

export function stopsToo(part: Part, most = MOST_MS): StopsToo {
  /** In a block: when, and the network's clock in what stood here then. */
  const done = new Map<string, { readonly at: number; readonly now: number }>(),
    /** The network has it, and nobody has seen yet what became of it. */
    out = new Map<string, Promise<boolean>>();
  const isDone = (address: string): boolean => Date.now() - (done.get(address)?.at ?? -JUST_MS) < JUST_MS,
    /** Stopped, and what stands here is from before it: somebody can have been named since, and nobody has looked. */
    isUnsure = ({ address, now }: Account): boolean => isDone(address) && now <= done.get(address)!.now,
    isStopped = (one: Account): boolean => isDone(one.address) && !isUnsure(one) && !toStop(one);
  const read = (): Read => {
    const here = readOf(part.here.read());
    if (typeof here === 'string') return here;
    if (!here.value) return [];
    const all = readOf(part.accounts.read());
    return typeof all === 'string' ? all : all.value;
  };
  const clockOf = (address: string): number => {
    const now = read();
    return typeof now === 'string' ? 0 : (now.find((one) => one.address === address)?.now ?? 0);
  };
  const sorted = (all: readonly Account[]) => {
    const offer = readOf(part.offer.read()),
      onlySigns = typeof offer !== 'string' && offer.value.onlySigns === true,
      claimed = all.filter(isClaimed),
      left = all.filter((one) => toStop(one) && !isClaimed(one) && !isUnsure(one)),
      mine = left.filter((one) => stopsWith(one, onlySigns) !== null);
    return {
      claimed,
      mine,
      others: left.filter((one) => !mine.includes(one)),
      done: all.filter(isStopped),
      unsure: all.filter(isUnsure),
      empty: all.filter((one) => isNearlyEmpty(one) && !isClaimed(one) && !isUnsure(one)),
      key: mine.some((one) => stopsWith(one, onlySigns) === 'main key'),
    };
  };
  const isOpen = (now: Read): boolean => now === 'loading' || (typeof now !== 'string' && now.some(isUnsure));
  /** Somebody has to watch it, or nobody asks for it. After a stop it is asked for anew. */
  async function readBy(end: Promise<unknown>): Promise<Read> {
    let now = read();
    if (!isOpen(now)) return now;
    if (now !== 'loading') part.again();
    let tell = (): void => undefined;
    const came = new Promise<void>((resolve) => void (tell = resolve)),
      look = (): void => {
        now = read();
        if (!isOpen(now)) tell();
      },
      watched: readonly Pick<Live<unknown>, 'watch'>[] = [part.here, part.accounts, part.offer],
      stops = watched.map((one) => one.watch(look));
    look();
    await Promise.race([came, end]);
    for (const stop of stops) stop();
    return now;
  }
  /** Comes back as soon as the network has it, or it surely didn't go. What became of it is noted whenever it is known, also after the freeze went. */
  async function stop({ address: account, key, everydayHere }: Account): Promise<void> {
    // Pressed again while the first one is still on its way: nobody is asked for a second face.
    if (out.has(account)) return;
    // Somebody was named since an earlier one, so that one says nothing about this one.
    done.delete(account);
    const offer = readOf(part.offer.read()),
      both = key === 'main' && everydayHere && typeof offer !== 'string' && offer.value.onlySigns !== true;
    // A browser can know a main key that this device doesn't have, and a face can stay away. The wallet that is open here stops it too.
    if (both && (await sent({ do: 'stop all', account, by: 'everyday wallet' }))) return;
    await sent({ do: 'stop all', account });
  }
  /** False: it surely didn't go, or nobody can say that it did. */
  async function sent(order: Extract<ProtectedOrder, { do: 'stop all' }>): Promise<boolean> {
    const { account } = order,
      reviewed = await part.review(order);
    if ('refused' in reviewed) return false;
    const ended = part.send(reviewed).then(
      ({ result }) => result === 'done',
      () => false,
    );
    let isOver = false;
    void ended.then((went) => {
      isOver = true;
      out.delete(account);
      if (went) done.set(account, { at: Date.now(), now: clockOf(account) });
    });
    // Over already, whichever way: it isn't on its way any more, and what came of it is noted.
    if (!(await part.out(reviewed)) || isOver) return ended;
    out.set(account, ended);
    return true;
  }
  return {
    says() {
      const now = read();
      if (now === 'loading') return ['If you have protected money, this stops it on the network too, where this device has a key for it.'];
      if (now === 'unread') return [`${UNREAD} Our app takes nothing out of it, but whoever has its everyday wallet can go past our app.`];
      const { claimed, mine, others, done, unsure, empty, key } = sorted(now);
      return [
        ...(done.length ? ['Protected money is stopped on the network already.'] : []),
        ...(unsure.length
          ? ['Protected money was stopped on the network a moment ago. This looks again whether anybody was named there since.']
          : []),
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
      const { claimed, mine, others, unsure, done: before } = sorted(now),
        work = async (): Promise<void> => {
          // One after the other: a device asks for one face at a time.
          for (const one of mine) await stop(one).catch(() => undefined);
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
            : unsure.length
              ? UNSURE
              : mine.length || before.length
                ? STOPPED
                : null;
      return [words, claimed.length ? CLAIMED : null].filter((one) => one !== null).join(' ') || null;
    },
  };
}
const STOPPED = 'Your protected money is stopped on the network too.';
const OUT = 'The network has the stop for your protected money too, but it isn’t through yet. Look there that it went through.';
const UNSURE =
  'Your protected money was stopped on the network a moment ago. We couldn’t look since whether anybody was named there again. Look there.';
const LATER = 'Once you are signed in, open it and press “Stop everything”, on the device that holds its main key.';
const NOT_STOPPED = `Your protected money isn’t surely stopped on the network. ${LATER}`;
const UNREAD = 'We couldn’t look whether you have protected money.';
const CLAIMED = 'Your friends’ claim on your protected money goes on, and nothing leaves it meanwhile.';
