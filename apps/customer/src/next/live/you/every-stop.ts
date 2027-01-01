/**
 * Everything that the one press stops besides the account itself. A freeze is ours: our services send nothing new for whoever is frozen, and that is enough
 * for whatever they have to sign each time. It is not enough for what somebody else, or a contract, can go on spending without a new signature of theirs: an
 * allowance, a card shared with a friend, a loan allowed beforehand. Each of those brings its own stop and stands in the list in `live/index.ts`.
 */
import { sleep } from '@intafaced/contracts/sleep';

/** So long the freeze waits for somebody's face and for the network, and not a moment longer. */
export const MOST_MS = 12_000;
/** The list gives each stop a little more, so that it can still say itself how far it came. */
const LIST_MS = MOST_MS + 500;

export interface StopsToo {
  /** What the press does there, before it. */
  says(): readonly string[];
  /** Does it. What came of it, for a person. Null: there was nothing to stop. */
  run(): Promise<string | null>;
  /** Said where nobody knows whether it is stopped, and what to do then. */
  readonly unsure: string;
}

/**
 * All of them at once, for none may keep another one waiting. One that fails or hangs holds up neither the others nor the freeze, and it is said.
 * Only one of them may ask for a face, because a device asks for one at a time. That is protected money. The others use a signature that was kept.
 */
export function everyStop(stops: readonly StopsToo[], most = LIST_MS): Pick<StopsToo, 'says' | 'run'> {
  return {
    says: () =>
      stops.flatMap((one) => {
        try {
          return one.says();
        } catch {
          return [one.unsure];
        }
      }),
    async run() {
      const words = await Promise.all(
        stops.map(async (one) => {
          try {
            return await Promise.race([one.run(), sleep(most).then(() => one.unsure)]);
          } catch {
            return one.unsure;
          }
        }),
      );
      return words.filter((one) => one !== null).join(' ') || null;
    },
  };
}
