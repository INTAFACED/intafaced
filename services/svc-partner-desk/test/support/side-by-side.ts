import { until } from '@intafaced/feature-test-kit';
import { call } from './client.js';
import { World } from './world.js';

/** With this the service starts with a stopwatch of its own, which `forward` moves. */
export const OWN_STOPWATCH = { NODE_OPTIONS: `--import=${new URL('./own-stopwatch.mjs', import.meta.url).href}` };

/** One test in a world of its own, so that others can run beside it. The service there has a stopwatch that `forward` moves. */
export async function inAWorld(settings: Record<string, string>, test: (world: World) => Promise<void>): Promise<void> {
  const world = await World.open({ ...OWN_STOPWATCH, ...settings });
  try {
    await test(world);
  } catch (error) {
    // What the test found comes first. What closing finds is told beside it.
    await world.close().catch((also: unknown) => console.error(also));
    throw error;
  }
  await world.close();
}

/**
 * The service's own stopwatch goes on by this much, as if so much time had passed for what it keeps. With `dayToo` its time of day does as
 * well, by which it counts what each part of its share has used.
 */
export async function forward({ service }: Pick<World, 'service'>, ms: number, dayToo = false): Promise<void> {
  await new Promise<void>((done, failed) => {
    const gone = (): void => failed(new Error(`the service is gone:\n${service.output}`));
    const answered = (answer: unknown): void => {
      if (typeof answer !== 'object' || answer === null || !('stopwatchForwardMs' in answer)) return;
      service.child.off('message', answered).off('exit', gone);
      done();
    };
    service.child.on('message', answered).once('exit', gone);
    service.child.send({ stopwatchForwardMs: ms, dayToo }, (error) => error && failed(error));
  });
}

/**
 * Moves the venue's clock to this moment, and comes back when the service has asked for the time since then, as `World.set` does. The service
 * asks at most once a second. That second passes on its stopwatch and not for real.
 */
export async function moveClock(world: World, to: number): Promise<void> {
  await call(world.venueUrl, 'POST', '/_fake/set', { clockOffsetMs: to - Date.now() });
  const since = Date.now();
  await forward(world, 1_000);
  await until(
    'the service to ask for the time',
    async () => (await world.venueState()).requests.some((r) => r.type === 'exchangeStatus' && !r.fromTest && r.at >= since),
    { good: (is) => is, everyMs: 10 },
  );
}
