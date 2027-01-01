/**
 * The one stop, as far as it reaches protected money. A freeze is ours, and the network knows nothing of it: whoever has an everyday wallet or an allowance
 * pays on without us. So the press that freezes also signs the contract's own stop, for each account that this device can stop.
 *
 * The freeze waits for that, because it signs this very device out. It never waits long, and whatever becomes of this, it goes.
 */
import { sleep } from '@intafaced/contracts/sleep';
import type { Known } from '../../plug';
import { someRead } from '../../base/known';
import { stopsWith, toStop } from '../../base/protected-said';
import type { Account, Protected } from '../../plug/protected';

/** So long the freeze waits for somebody's face and for the network, and not a moment longer. */
export const MOST_MS = 12_000;
/** What this page stopped just now is stopped, whatever an older answer still says. */
const JUST_MS = 60_000;

const valueOf = <T>(now: Known<T>): T | null => ('value' in now ? now.value : null);
export interface StopsToo {
  /** What the press does there, before it. */
  says(): readonly string[];
  /** Does it. What came of it, for a person. Null: there was nothing to stop. */
  run(): Promise<string | null>;
}
type Part = Pick<Protected, 'here' | 'offer' | 'accounts' | 'review' | 'send' | 'out'>;
export function stopsToo(part: Part, most = MOST_MS): StopsToo {
  const stopped = new Map<string, number>();
  const now = (): { readonly mine: readonly Account[]; readonly others: readonly Account[]; readonly key: boolean } => {
    const all = valueOf(part.here.read()) === true ? [...someRead(part.accounts.read())] : [],
      onlySigns = valueOf(part.offer.read())?.onlySigns === true,
      left = all.filter((one) => toStop(one) && !isStopped(one.address)),
      mine = left.filter((one) => stopsWith(one, onlySigns) !== null);
    return { mine, others: left.filter((one) => !mine.includes(one)), key: mine.some((one) => stopsWith(one, onlySigns) === 'main key') };
  };
  const isStopped = (address: string): boolean => Date.now() - (stopped.get(address) ?? -JUST_MS) < JUST_MS;
  /** `out`: the network has it, and nobody has seen it in a block yet. */
  async function stop(account: string): Promise<'done' | 'out' | 'not'> {
    const reviewed = await part.review({ do: 'stop all', account });
    if ('refused' in reviewed) return 'not';
    const sent = part.send(reviewed);
    if (!(await part.out(reviewed))) return (await sent).result === 'done' ? 'done' : 'not';
    stopped.set(account, Date.now());
    return (await sent).result === 'done' ? 'done' : 'out';
  }
  return {
    says() {
      const { mine, others, key } = now();
      return [
        ...([...stopped.keys()].some(isStopped) ? ['Protected money is stopped on the network already.'] : []),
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
      ];
    },
    async run() {
      const { mine, others } = now(),
        became = new Map<string, 'done' | 'out' | 'not'>(),
        work = async (): Promise<void> => {
          // One after the other: a device asks for one face at a time.
          for (const { address } of mine) became.set(address, await stop(address).catch(() => 'not' as const));
        };
      if (!mine.length && !others.length) return [...stopped.keys()].some(isStopped) ? STOPPED : null;
      await Promise.race([work(), sleep(most)]);
      if (others.length || mine.some(({ address }) => became.get(address) !== 'done' && !isStopped(address))) return NOT_STOPPED;
      return mine.every(({ address }) => became.get(address) === 'done') ? STOPPED : OUT;
    },
  };
}
const STOPPED = 'Your protected money is stopped on the network too.';
const OUT = 'The network has the stop for your protected money too. Look there that it went through.';
const NOT_STOPPED =
  'Your protected money isn’t surely stopped on the network. Once you are signed in, open it and press “Stop everything”, on the device that holds its main key.';
