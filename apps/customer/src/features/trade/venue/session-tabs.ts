type Locks = Pick<LockManager, 'request' | 'query'>;

const RECOUNT_MS = 2_000;
const browserLocks = (): Locks | undefined => (typeof navigator === 'undefined' ? undefined : navigator.locks);

export function sessionTabs(address: string, locks = browserLocks()) {
  const name = `intafaced.trading-session:${address.toLowerCase()}`;
  let only = true;
  return {
    onlyThisTab: () => only,
    subscribe(changed: () => void) {
      if (!locks) return () => undefined;
      const left = new AbortController();
      const until = new Promise<void>((leave) => left.signal.addEventListener('abort', () => leave(), { once: true }));
      void locks.request(name, { mode: 'shared', signal: left.signal }, () => until).catch(() => undefined);
      const count = async () => {
        const now = await locks.query().catch(() => null);
        const next = !now?.held || now.held.filter((lock) => lock.name === name).length < 2;
        if (left.signal.aborted || next === only) return;
        only = next;
        changed();
      };
      void count();
      const again = setInterval(() => void count(), RECOUNT_MS);
      return () => {
        clearInterval(again);
        left.abort();
        only = true;
      };
    },
  };
}
