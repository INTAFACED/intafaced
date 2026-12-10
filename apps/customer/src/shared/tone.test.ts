// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('a tone', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const audio = () => {
    const made = vi.fn();
    class FakeAudio {
      state = 'running';
      currentTime = 0;
      destination = {};
      constructor() {
        made();
      }
      createOscillator() {
        return { type: '', frequency: { value: 0 }, connect: (n: unknown) => n, start() {}, stop() {} };
      }
      createGain() {
        return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n: unknown) => n };
      }
    }
    vi.stubGlobal('AudioContext', FakeAudio);
    return made;
  };

  it('makes no audio on a page no one has pressed yet', async () => {
    const made = audio();
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false } });
    const { playTone } = await import('./tone');
    await playTone([440]);
    expect(made).not.toHaveBeenCalled();
  });

  it('plays once the page has been pressed, and where the browser does not say', async () => {
    const made = audio();
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    await (await import('./tone')).playTone([440]);
    expect(made).toHaveBeenCalledTimes(1);
    vi.resetModules();
    vi.stubGlobal('navigator', {});
    await (await import('./tone')).playTone([440]);
    expect(made).toHaveBeenCalledTimes(2);
  });
});
