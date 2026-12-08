// @vitest-environment happy-dom
import { Component, Suspense, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILD_RELOAD_KEY, lazyPart, lazyRoom, loadWithRetry, reloadIntoNewBuild, retryFailedRooms } from './lazy-room';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUNNING = '/assets/index-old.js';
const NEW = '/assets/index-new.js';
const running = () => RUNNING;

class Catch extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  override render() {
    return this.state.error ? <p role="alert">{this.state.error}</p> : this.props.children;
  }
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const gone = (): Promise<{ default: () => null }> =>
  Promise.reject(new Error('Failed to fetch dynamically imported module: /assets/Room-old.js'));

describe('loadWithRetry', () => {
  it('asks again after each failure and answers with the first file that loads', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('dropped')).mockRejectedValueOnce(new Error('dropped')).mockResolvedValue('room');
    const waits: number[] = [];
    await expect(loadWithRetry(load, [300, 1_200], async (ms) => void waits.push(ms))).resolves.toBe('room');
    expect(load).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([300, 1_200]);
  });

  it('fails with the last error once every request failed', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('first'))
      .mockRejectedValueOnce(new Error('second'))
      .mockRejectedValue(new Error('last'));
    await expect(loadWithRetry(load, [0, 0], async () => undefined)).rejects.toThrow('last');
    expect(load).toHaveBeenCalledTimes(3);
  });
});

describe('a tab left open while a new build goes out', () => {
  it('reloads into the new build when index.html names a different entry', async () => {
    const reload = vi.fn();
    await expect(reloadIntoNewBuild(async () => NEW, reload, running)).resolves.toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(BUILD_RELOAD_KEY)).toBe(NEW);
  });

  it('does not reload when the build it runs is still the one served', async () => {
    const reload = vi.fn();
    await expect(reloadIntoNewBuild(async () => RUNNING, reload, running)).resolves.toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads into one build once, never in a loop', async () => {
    const reload = vi.fn();
    await reloadIntoNewBuild(async () => NEW, reload, running);
    await expect(reloadIntoNewBuild(async () => NEW, reload, running)).resolves.toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when index.html cannot be read', async () => {
    const reload = vi.fn();
    await expect(reloadIntoNewBuild(async () => Promise.reject(new Error('offline')), reload, running)).resolves.toBe(false);
    await expect(reloadIntoNewBuild(async () => null, reload, running)).resolves.toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('a room whose old file is gone reloads the tab once instead of showing the failure', async () => {
    const reload = vi.fn();
    const Room = lazyRoom(gone, { delays: [0, 0], servedEntry: async () => NEW, reload });
    await act(async () =>
      root.render(
        <Catch>
          <Suspense fallback={<p>Opening room</p>}>
            <Room />
          </Suspense>
        </Catch>,
      ),
    );
    await act(async () => {
      await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    });
    expect(host.textContent).toBe('Opening room');
  });

  it('after that one reload, the same missing file shows the failure', async () => {
    sessionStorage.setItem(BUILD_RELOAD_KEY, NEW);
    const reload = vi.fn();
    const Room = lazyRoom(gone, { delays: [0, 0], servedEntry: async () => NEW, reload });
    await act(async () =>
      root.render(
        <Catch>
          <Suspense fallback={<p>Opening room</p>}>
            <Room />
          </Suspense>
        </Catch>,
      ),
    );
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(host.querySelector('[role="alert"]')?.textContent).toContain('/assets/Room-old.js');
    });
    expect(reload).not.toHaveBeenCalled();
  });
});

// Safari keeps a room broken once a file it imports failed: every later request for the room fails without asking.
describe('Try again on a file the browser will not ask for again', () => {
  const failure = () => host.querySelector('[role="alert"]');
  async function openThenTryAgain(servedEntry: () => Promise<string | null>) {
    const load = vi.fn(gone);
    const reload = vi.fn();
    const Room = lazyRoom(load, { delays: [], servedEntry, reload });
    const show = (key: string) =>
      act(async () =>
        root.render(
          <Catch key={key}>
            <Suspense fallback={<p>Opening room</p>}>
              <Room />
            </Suspense>
          </Catch>,
        ),
      );
    await show('first');
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(failure()).not.toBeNull();
    });
    expect(reload).not.toHaveBeenCalled();
    retryFailedRooms();
    await show('again');
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    return reload;
  }

  it('loads the page again when the file still fails and the app can be reached', async () => {
    sessionStorage.setItem(BUILD_RELOAD_KEY, RUNNING); // the build this tab already reloaded into
    const reload = await openThenTryAgain(async () => RUNNING);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(failure()).toBeNull();
  });

  it('shows the failure instead while the app cannot be reached', async () => {
    const reload = await openThenTryAgain(async () => Promise.reject(new Error('offline')));
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(failure()).not.toBeNull();
    });
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('lazyPart', () => {
  it('waits behind Suspense until its file arrives; once loaded, or preloaded, it draws in the same pass', async () => {
    const Room = ({ name }: { name: string }) => <p data-testid="room">{name}</p>;
    let arrive!: () => void;
    const load = vi.fn(() => new Promise<{ default: typeof Room }>((resolve) => (arrive = () => resolve({ default: Room }))));
    const Part = lazyPart(load);
    const draw = (name: string) =>
      act(() => root.render(<Suspense fallback={<p data-testid="later" />}>{<Part key={name} name={name} />}</Suspense>));
    draw('first');
    expect(host.querySelector('[data-testid="later"]')).not.toBeNull();
    await act(async () => arrive());
    expect(host.querySelector('[data-testid="room"]')?.textContent).toBe('first');
    // A new one, drawn after the file is in, draws at once: no pass behind the fallback.
    draw('second');
    expect(host.querySelector('[data-testid="later"]')).toBeNull();
    expect(host.querySelector('[data-testid="room"]')?.textContent).toBe('second');

    const Preloaded = lazyPart(() => Promise.resolve({ default: Room }));
    await Preloaded.preload();
    act(() => root.render(<Suspense fallback={<p data-testid="later" />}>{<Preloaded name="third" />}</Suspense>));
    expect(host.querySelector('[data-testid="later"]')).toBeNull();
    expect(host.querySelector('[data-testid="room"]')?.textContent).toBe('third');
  });
});
