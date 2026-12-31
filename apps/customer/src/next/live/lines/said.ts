/** Whether Home had something to say in the place of the one sentence: the sentence itself, or that safe money is short. */
import { safeAgainst } from '../../base/safe-short.ts';
import type { Known, Live } from '../../plug.ts';
import type { Lines } from '../../plug/lines.ts';
import type { SafeMoneyStatus } from '../../plug/safe-money.ts';
import { derive } from '../store.ts';

/** As long as nobody can tell, it is `loading`: then what the last visit said stays. */
export const createSaid = ({ now, soon }: Pick<Lines, 'now' | 'soon'>, safe: Live<SafeMoneyStatus>): Live<boolean> =>
  derive((get): Known<boolean> => {
    const [line, follows, money] = [get(now), soon && get(soon), get(safe)];
    if ('value' in line && line.value) return { is: 'known', value: true, at: line.at };
    const short = 'value' in money ? safeAgainst(money.value) : null;
    if (short) return { is: 'known', value: true, at: Date.now() };
    return short === null || (follows && (!('value' in follows) || follows.value !== 'no'))
      ? { is: 'loading' }
      : { is: 'known', value: false, at: Date.now() };
  });
