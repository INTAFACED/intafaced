import { expect, it, vi } from 'vitest';
import { isSoftwareGpu, sleepFor, startLiquid, STEPS, Watch } from './liquid.ts';

const RENDERER = 0x1f01;
const UNMASKED_RENDERER_WEBGL = 0x9246;
const QUERY_RESULT_AVAILABLE = 0x8867;
const QUERY_RESULT = 0x8866;
const TIME_ELAPSED_EXT = 0x88bf;
const GPU_DISJOINT_EXT = 0x8fbb;

function mockGl({
  unmasked,
  renderer = 'WebKit WebGL',
  hasDebug = true,
  frameMs = 20,
}: {
  unmasked?: string | null;
  renderer?: string | null;
  hasDebug?: boolean;
  frameMs?: number;
}) {
  let queries = 0;
  return {
    RENDERER,
    QUERY_RESULT_AVAILABLE,
    QUERY_RESULT,
    get queries(): number {
      return queries;
    },
    getExtension(name: string): unknown {
      if (name === 'WEBGL_debug_renderer_info') return hasDebug ? { UNMASKED_RENDERER_WEBGL } : null;
      if (name === 'EXT_disjoint_timer_query_webgl2') return { TIME_ELAPSED_EXT, GPU_DISJOINT_EXT };
      return null;
    },
    getParameter(pname: number): unknown {
      if (pname === UNMASKED_RENDERER_WEBGL) return unmasked ?? null;
      if (pname === RENDERER) return renderer;
      if (pname === GPU_DISJOINT_EXT) return false;
      return null;
    },
    createQuery(): WebGLQuery {
      queries++;
      return {};
    },
    beginQuery(): void {},
    endQuery(): void {},
    deleteQuery(): void {},
    getQueryParameter(_: WebGLQuery, pname: number): unknown {
      if (pname === QUERY_RESULT_AVAILABLE) return true;
      if (pname === QUERY_RESULT) return frameMs * 1e6;
      return 0;
    },
  };
}

// Catches: an idle desktop page spinning requestAnimationFrame every 1 ms forever once speed decays to zero.
it('sleeps one second at rest when idle or reduced motion, and wakes right after a short busy pause', () => {
  expect(sleepFor({ rests: true, flows: true, over: 0, busy: 0, now: 70_000, every: 41, elapsed: 0 })).toBe(1000);
  expect(sleepFor({ rests: true, flows: true, over: 0, busy: 50_000, now: 70_000, every: 41, elapsed: 0 })).toBe(1000);
  expect(sleepFor({ rests: true, flows: true, over: 0, busy: 70_260, now: 70_000, every: 41, elapsed: 0, wakesOnBusy: true })).toBe(261);
  expect(sleepFor({ rests: true, flows: true, over: 1, busy: 70_260, now: 70_000, every: 41, elapsed: 0, wakesOnBusy: true })).toBe(1000);
  expect(sleepFor({ rests: true, flows: false, over: 0, busy: 70_260, now: 70_000, every: 41, elapsed: 0, wakesOnBusy: false })).toBe(1000);
  expect(sleepFor({ rests: false, flows: false, over: 0, busy: 0, now: 1000, every: 41, elapsed: 0 })).toBe(1000);
  expect(sleepFor({ rests: false, flows: true, over: 0, busy: 0, now: 1000, every: 41, elapsed: 5 })).toBe(30);
});

// Catches: SwiftShader and other software renderers burning CPU threads before timing queries ever trip.
it('detects software WebGL renderers via debug info and renderer fallback', () => {
  expect(isSoftwareGpu(mockGl({ unmasked: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)' }))).toBe(true);
  expect(isSoftwareGpu(mockGl({ unmasked: 'llvmpipe (LLVM 15.0.7, 256 bits)' }))).toBe(true);
  expect(isSoftwareGpu(mockGl({ unmasked: 'Microsoft Basic Render Driver' }))).toBe(true);
  expect(isSoftwareGpu(mockGl({ unmasked: 'Apple Software Renderer' }))).toBe(true);
  expect(isSoftwareGpu(mockGl({ hasDebug: false, renderer: 'Google SwiftShader' }))).toBe(true);
  expect(isSoftwareGpu(mockGl({ unmasked: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)' }))).toBe(false);
  expect(isSoftwareGpu(mockGl({ hasDebug: false, renderer: 'WebKit WebGL' }))).toBe(false);
});

// Catches: Watch stopping at the 10 FPS step and never reaching the frozen static step on a slow GPU.
it('skips timer queries on a software renderer and steps a chronically slow GPU all the way down to still', () => {
  const softGl = mockGl({ unmasked: 'Google SwiftShader' });
  const softWatch = new Watch(softGl);
  expect(softWatch.software).toBe(true);
  softWatch.begin();
  softWatch.end();
  expect(softGl.queries).toBe(0);
  expect(softWatch.step(STEPS.length - 1)).toBe(STEPS.length - 1);

  const slowGl = mockGl({ unmasked: 'ANGLE (Intel, Intel(R) UHD Graphics)', frameMs: 25 });
  const slowWatch = new Watch(slowGl);
  expect(slowWatch.software).toBe(false);
  let step = STEPS.length - 2;
  for (let i = 0; i < 80; i++) {
    step = slowWatch.step(step);
    slowWatch.begin();
    slowWatch.end();
  }
  expect(step).toBe(STEPS.length - 1);
  expect(STEPS[step]!.every).toBe(Infinity);
});

// Catches: a Windows PC that woke up, or whose graphics started anew, showing no background and no glass until the page was loaded again.
it('gives the liquid back after the graphics were taken away and came back', () => {
  class Never {
    observe(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal('ResizeObserver', Never);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  const gl = new Proxy(
      {},
      {
        get: (_, k) =>
          k === 'getExtension'
            ? () => null
            : k === 'getParameter'
              ? () => 'SwiftShader'
              : typeof k === 'string' && /^[A-Z]/.test(k)
                ? 1
                : () => 1,
      },
    ),
    canvas = Object.assign(new EventTarget(), { getContext: () => gl, toggleAttribute: vi.fn(), clientWidth: 100, clientHeight: 100 }),
    said: string[] = [],
    stop = startLiquid(
      canvas as never,
      { begin: () => said.push('begin'), gone: () => said.push('gone'), fail: () => said.push('fail') },
      true,
    ),
    lost = new Event('webglcontextlost', { cancelable: true });
  canvas.dispatchEvent(lost);
  // Without this word the browser never gives it back.
  expect(lost.defaultPrevented).toBe(true);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  stop();
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  vi.unstubAllGlobals();
  expect(canvas.toggleAttribute).toHaveBeenLastCalledWith('data-css-rim', true);
  expect(said).toEqual(['begin', 'gone', 'begin']);
});

// Catches: returning Desk -> Home destroying and recompiling WebGL shaders instead of reusing the paused Liquid on the kept canvas.
it('pauses and reuses the same Liquid instance across hidden/visible Activity cycles and destroys it on close', () => {
  class Never {
    observe(): void {}
    disconnect(): void {}
  }
  vi.stubGlobal('ResizeObserver', Never);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  let contextCalls = 0;
  const gl = new Proxy(
    {},
    {
      get: (_, k) =>
        k === 'getExtension' ? () => null : k === 'isContextLost' ? () => false : typeof k === 'string' && /^[A-Z]/.test(k) ? 1 : () => 1,
    },
  );
  const canvas = Object.assign(new EventTarget(), {
    toggleAttribute: vi.fn(),
    getContext: () => {
      contextCalls += 1;
      return gl;
    },
    clientWidth: 100,
    clientHeight: 100,
  });
  const got: unknown[] = [];
  const stop1 = startLiquid(canvas as never, { begin: (l) => got.push(l), gone: () => {}, fail: () => {} }, true);
  expect(got).toHaveLength(1);
  const initialCalls = contextCalls;
  expect(initialCalls).toBeGreaterThan(0);
  (got[0] as { pause(): void }).pause();
  stop1();

  // Re-attaching on the same connected canvas reuses the paused instance with 0 new WebGL contexts.
  expect(canvas.toggleAttribute).toHaveBeenCalledWith('data-css-rim', false);
  const stop2 = startLiquid(canvas as never, { begin: (l) => got.push(l), gone: () => {}, fail: () => {} }, true);
  expect(got).toHaveLength(2);
  expect(got[1]).toBe(got[0]);
  expect(contextCalls).toBe(initialCalls);

  // Closing removes it from cache so a future attach creates a fresh instance.
  (got[0] as { close(): void }).close();
  stop2();
  const stop3 = startLiquid(canvas as never, { begin: (l) => got.push(l), gone: () => {}, fail: () => {} }, true);
  expect(got).toHaveLength(3);
  expect(got[2]).not.toBe(got[0]);
  expect(contextCalls).toBe(initialCalls * 2);
  stop3();

  // Hidden WebGL context loss while paused must call preventDefault() and evict the dead Liquid so return recovers.
  const stop4 = startLiquid(canvas as never, { begin: (l) => got.push(l), gone: () => {}, fail: () => {} }, true);
  (got.at(-1) as { pause(): void }).pause();
  stop4();
  const hiddenLost = new Event('webglcontextlost', { cancelable: true });
  canvas.dispatchEvent(hiddenLost);
  expect(hiddenLost.defaultPrevented).toBe(true);
  const stop5 = startLiquid(canvas as never, { begin: (l) => got.push(l), gone: () => {}, fail: () => {} }, true);
  expect(got.at(-1)).not.toBe(got.at(-2));
  stop5();
  vi.unstubAllGlobals();
});
