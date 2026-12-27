import type { LockManagerLike } from './session-restore';

/**
 * Only one tab at a time may renew the sign-in, and Chrome gives no turn to a page it opens out of sight before somebody looks at it. So the desk that opens
 * behind the film stood empty for everybody who is signed in. The film is looked at: it can take the turn, and lends it to the page it opens. The two write to
 * each other here, only whose turn it is. Where nobody lends one, the page's own comes once it is seen, as before.
 */
export const TURN = 'intafaced.next.film.turn';

export function lentTurn(locks: LockManagerLike): LockManagerLike {
  return {
    request<T>(name: string, callback: () => Promise<T>): Promise<T> {
      const id = crypto.randomUUID(),
        say = (word: string): void => {
          try {
            localStorage.setItem(TURN, `${word} ${id}`);
          } catch {
            // then nobody is asked, and its own turn comes
          }
        };
      let work: Promise<T> | null = null;
      // Whichever comes first, and only once: both turns are given back when the work is done.
      const go = (): Promise<T> => (work ??= callback());
      return new Promise<T>((done, fail) => {
        const lent = (e: StorageEvent): void => {
          if (e.key !== TURN || e.newValue !== `yours ${id}`) return;
          removeEventListener('storage', lent);
          void go()
            .then(done, fail)
            .finally(() => say('done'));
        };
        addEventListener('storage', lent);
        void locks
          .request(name, go)
          .then(done, fail)
          .finally(() => removeEventListener('storage', lent));
        say('wants');
      });
    },
  };
}
