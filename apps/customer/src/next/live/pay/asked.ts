import type { RoomDeps } from '../rooms/index';
import type { Store } from '../store';

/** What a press reads, once, as it begins. */
type Open = Readonly<Record<'userId' | 'address', Pick<Store<string | null>, 'read'>>> & {
  readonly brought?: Pick<Store<string | null>, 'read'> | undefined;
};

/** One press that pays a shop, a bill or a pass: who pressed, and with which wallet open. Nobody else and no other wallet signs for it. */
export interface Press {
  readonly user: string | null;
  readonly from: string | null;
  /** The wallet they brought, by its name. Null: the one we made. */
  readonly name: string | null;
  /** Aborted once they have left. Left out for the one we made: it asks in this page, and the hold is the yes. */
  readonly left?: AbortSignal;
}
const open = new Set<AbortController>();
/** Called on the first line of a room's press, before anything is waited for: whoever leaves while the payment is still being prepared has left as well. */
export async function press<T>({ userId, address, brought }: Open, work: (one: Press) => Promise<T>): Promise<T> {
  const name = brought?.read() ?? null,
    mine = new AbortController();
  if (name !== null) open.add(mine);
  try {
    return await work({ user: userId.read(), from: address.read(), name, ...(name === null ? {} : { left: mine.signal }) });
  } finally {
    open.delete(mine);
  }
}
/** For a room whose whole work is one press: its wallet signs nothing any more once they have left. */
export const pressed = <D extends Open & Pick<RoomDeps, 'sign'>, T>(deps: D, work: (deps: D) => Promise<T>): Promise<T> =>
  press(deps, ({ left }) =>
    work({
      ...deps,
      sign: async (request, chainId, by) => {
        const said = await deps.sign(request, chainId, by, left);
        return left?.aborted ? { status: 'rejected' } : said;
      },
    }),
  );
/** They left the room, so no press of theirs there counts any more, whichever of them still waits. */
export const leaveAsked = (): void => {
  for (const one of open) one.abort();
};
