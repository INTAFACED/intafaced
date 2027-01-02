/** What a press moves to an idea or a copy, or back from one, for whoever counts all their money. It comes with the first of those parts. */
import { dec, str, ZERO } from '../../../data/decimal';
import type { Dec } from '../../plug';
import type { AlonePart } from '../../plug/alone';
import { userId } from '../services';
import { ideaRun, isMoving, nowMoves, worthOf, type Going } from './ideas';

/** So long after it left, the account it went to can still be read as it was before. */
const LATELY_MS = 2 * 60_000;
/** What one press moves, told to whoever counts all their money. */
function movesOf(id: string, of: Pick<Going, 'from' | 'to' | 'amount'>): { leaves(): void; ends(arrived: boolean): void } {
  const user = userId.read();
  const way = { id, ...of, asset: 'USDC', takes: of.amount, user: user ?? '' };
  return {
    leaves: () => nowMoves(id, { ...way, unsaid: true }),
    // it stands there until both places were read after it
    ends(arrived: boolean) {
      if (!isMoving(id)) return;
      if (arrived) nowMoves(id, { ...way, there: true });
      setTimeout(() => nowMoves(id, null), LATELY_MS);
    },
  };
}
export const movesToIdea = (id: string, amount: Dec) => movesOf(id, { from: 'trading', to: 'ideas', amount });
/** The same part, with what each press moves told to whoever counts all their money. */
export function countsIdeas(part: AlonePart): AlonePart {
  return {
    ...part,
    async start(ask, step) {
      let money: ReturnType<typeof movesOf> | null = null;
      const end = await part.start(ask, (now, much) => {
        if (now === 'move_money') {
          // Some of it can lie in the account already, and only the rest leaves theirs.
          money = movesToIdea(`idea-in:${ask.id}`, much ?? ask.money);
          money.leaves();
        }
        step(now, much);
      });
      (money as ReturnType<typeof movesOf> | null)?.ends(end.is === 'trades');
      return end;
    },
    async bringBack(id, closes) {
      const user = userId.read();
      const run = user === null ? undefined : ideaRun(user, id);
      const worth = run ? dec(worthOf(run)) : null;
      if (worth === null || worth <= ZERO) return part.bringBack(id, closes);
      const money = movesOf(`idea-out:${id}:${Date.now()}`, { from: 'ideas', to: 'trading', amount: str(worth) });
      money.leaves();
      const end = await part.bringBack(id, closes);
      money.ends(end.ok);
      return end;
    },
  };
}
