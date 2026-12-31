type Subscription = { unsubscribe(): Promise<void> };

/** Identity can start before trade. Once its stream exists, the durable consumer also reads earlier stops. */
export function followStops(connect: () => Promise<Subscription>, waiting: () => void): Subscription {
  let subscription: Subscription | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  async function start() {
    try {
      subscription = await connect();
    } catch {
      if (stopped) return;
      waiting();
      timer = setTimeout(() => {
        pending = start();
      }, 10_000);
      timer.unref();
    }
  }
  let pending = start();
  return {
    async unsubscribe() {
      stopped = true;
      clearTimeout(timer);
      await pending;
      await subscription?.unsubscribe();
    },
  };
}
