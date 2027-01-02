// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { openPlug } from '../index';

afterEach(() => vi.unstubAllGlobals());

// Catches: lazy door wrapper deferring `enter` by a microtask once loaded, so `ui/door/index.tsx` reads stale `said`/`in` state on subsequent effects.
it('updates door state synchronously on subsequent enter calls through the lazy plug wrapper', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: 'none' } }), { status: 404, headers: { 'content-type': 'application/json' } }),
    ),
  );
  const { door, stop } = openPlug(true);
  try {
    await door.enter({ do: 'open', help: true });
    const initial = door.door.read();
    expect(initial.is === 'known' && initial.value.at).toBe('name');
    // Once the door chunk is loaded, `enter` must mutate door state synchronously before any await.
    void door.enter({ do: 'leave' });
    const afterLeave = door.door.read();
    expect(afterLeave.is === 'known' && afterLeave.value.at).toBe('outside');
    void door.enter({ do: 'open', help: true });
    const afterHelp = door.door.read();
    expect(afterHelp.is === 'known' && afterHelp.value.at).toBe('name');
  } finally {
    stop();
  }
});
