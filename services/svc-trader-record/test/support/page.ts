/* oxlint-disable typescript/no-explicit-any -- what a browser's tree gives back has no type here */
import { build } from 'esbuild';
import { createHash, webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import type { Assessed } from './assess.js';

/**
 * The page as a person meets it: the real script in a browser's tree, with the service behind it played. What counts is what stands on the screen,
 * what was asked, and what is left in the browser afterwards.
 */
const {
  outputFiles: [script],
} = await build({
  stdin: { contents: `import './page.js';`, resolveDir: fileURLToPath(new URL('../../page', import.meta.url)) },
  bundle: true,
  write: false,
  format: 'esm',
  target: 'es2023',
  plugins: [
    {
      // The coins and the colours come from the app when the page is made. Nothing here depends on them.
      name: 'without the look',
      setup(b) {
        b.onResolve({ filter: /^made:look$/ }, ({ path }) => ({ path, namespace: 'made' }));
        b.onLoad({ filter: /.*/, namespace: 'made' }, () => ({
          contents: `export const COINS = {}; export const LOGO_PATH = ''; export const TINT = {};`,
        }));
      },
    },
  ],
});
/** As a browser has it. But the sum of a file is there at once: a real one is made on another thread, on a slow machine only after the page has come to rest. */
const crypto = {
  randomUUID: () => webcrypto.randomUUID(),
  getRandomValues: (bytes: Uint8Array) => webcrypto.getRandomValues(bytes),
  subtle: { digest: async (_: string, bytes: Uint8Array) => new Uint8Array(createHash('sha256').update(bytes).digest()).buffer },
};
const NAMES = [
  'window',
  'document',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'navigator',
  'ResizeObserver',
  'requestAnimationFrame',
] as const;
const OURS = ['fetch', 'matchMedia', 'addEventListener', 'crypto', 'setTimeout'] as const;
const run = new Function(...NAMES, ...OURS, `return (async () => {${script!.text}\n})()`);

export interface Asked {
  readonly path: string;
  readonly body: Record<string, unknown> | undefined;
  readonly key: string | undefined;
}
/** `{ error }` is a refusal in the service's words, and a throw is a service that can't be reached. */
export type Answer = (asked: Asked) => unknown;
export const PACE = { pointsPerMinute: 400, small: 2, middle: 6, keepDays: 90 };

export class Page {
  readonly window: Window;
  readonly asked: Asked[] = [];
  /** What the page wants to do after a while. */
  private waiting: (() => void)[] = [];
  private constructor(private readonly answer: Answer) {
    this.window = new Window({ url: 'https://record.test/' });
  }

  /** `kept`: the same browser on another visit. `reloaded`: the same page, loaded once more. */
  static async open(answer: Answer, { hash = '', kept, reloaded }: { hash?: string; kept?: Page; reloaded?: Page } = {}): Promise<Page> {
    const page = new Page(answer);
    const { window } = page;
    const copy = (from: Page | undefined, name: 'localStorage' | 'sessionStorage'): void => {
      for (const [key, value] of Object.entries(from === undefined ? {} : { ...from.window[name] }))
        window[name].setItem(key, String(value));
    };
    copy(kept ?? reloaded, 'localStorage');
    copy(reloaded, 'sessionStorage');
    window.document.body.innerHTML = '<div class="glass" id="app"></div>';
    window.location.hash = hash;
    window.HTMLElement.prototype.scrollTo = () => undefined;
    window.HTMLElement.prototype.scrollIntoView = () => undefined;
    const soon = (what: () => void): unknown => page.waiting.push(what);
    const matchMedia = (): object => ({ matches: false, addEventListener: () => undefined });
    const ours = [page.fetch, matchMedia, window.addEventListener.bind(window), crypto, soon];
    await run(...NAMES.map((name) => Reflect.get(window, name)), ...ours);
    await page.rest();
    return page;
  }
  private readonly fetch = async (path: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<Response> => {
    const asked = { path, body: init.body === undefined ? undefined : JSON.parse(init.body), key: init.headers?.['idempotency-key'] };
    this.asked.push(asked);
    const given = await this.answer(asked);
    if (given instanceof Response) return given;
    const isError = typeof given === 'object' && given !== null && 'error' in given;
    return Response.json(given, { status: isError ? 400 : 200 });
  };

  /** What this browser has kept. */
  get records(): string {
    return this.window.localStorage.getItem('intafaced.records') ?? '[]';
  }
  get text(): string {
    return this.window.document.getElementById('app')!.textContent;
  }
  get hash(): string {
    return this.window.location.hash;
  }
  all(selector: string): any[] {
    return [...this.window.document.querySelectorAll(selector)];
  }
  $(selector: string): any {
    const found = this.window.document.querySelector(selector);
    if (found === null) throw new Error(`no ${selector} on the page: ${this.text.slice(0, 300)}`);
    return found;
  }
  buttons(words: string): any[] {
    return this.all('button').filter((b) => b.textContent.includes(words));
  }
  /** Everything that follows from what was done, up to the next answer that somebody holds back. */
  async rest(): Promise<void> {
    for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve));
  }
  /** That while has passed. */
  async later(): Promise<void> {
    for (const what of this.waiting.splice(0)) what();
    await this.rest();
  }
  async press(words: string): Promise<void> {
    const [button] = this.buttons(words);
    if (button === undefined) throw new Error(`no button "${words}": ${this.all('button').map((b) => b.textContent)}`);
    button.click();
    await this.rest();
  }
  async type(address: string): Promise<void> {
    const field = this.$('.field input');
    field.value = address;
    field.dispatchEvent(new this.window.Event('input', { bubbles: true }));
    await this.rest();
  }
  async ask(address: string): Promise<void> {
    await this.type(address);
    await this.press('Make the record');
  }
  /** A file whose bytes are there at once. A real one is read beside the page, and on a slow machine only after it has come to rest. */
  private file(name: string, text: string): File {
    const file = new File([text], name);
    return Object.assign(file, { arrayBuffer: async () => new TextEncoder().encode(text).buffer });
  }
  /** Drops a file onto the page. */
  async drop(name: string, text: string): Promise<void> {
    const event = new this.window.Event('drop', { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { types: ['Files'], files: [this.file(name, text)] } });
    this.window.dispatchEvent(event);
    await this.rest();
  }
  /** Chooses one in the box for files, which says nothing when it is the name it has already. */
  async choose(name: string, text: string): Promise<void> {
    const box = this.$('input[type=file]');
    Object.defineProperty(box, 'files', { configurable: true, value: [this.file(name, text)] });
    box.dispatchEvent(new this.window.Event('change'));
    await this.rest();
  }
  async close(): Promise<void> {
    await this.window.happyDOM.close();
  }
}

const ID = '11111111-1111-4111-8111-111111111111';
/** A finished record as the service gives it. */
export const finished = (address: string, { result, rows }: Pick<Assessed, 'result' | 'rows'>, more: Record<string, unknown> = {}) => ({
  record: {
    id: ID,
    address,
    state: 'ready',
    followed: false,
    followedSince: null,
    deletedBy: 'key',
    progress: { step: 'ready', trades: 0, funding: 0, transfers: 0, readTo: null, minutesLeft: null, isBesideOthers: false },
    failure: null,
    result: {
      ...result,
      events: rows.length,
      signedBy: result.signable ? 'Signed by INTAFACED, but only with a TEST KEY. That proves nothing yet.' : null,
      files: result.signable ? [{ format: 'csv', keyId: 'TEST-1', sha256: '', bytes: 1 }] : [],
      overviews: [],
      noFile: result.signable ? null : { code: 'not_signable', says: 'So there is no file to sign.' },
    },
    ...more,
  },
  events: rows,
});
export type Finished = ReturnType<typeof finished>;
/** A service that has these records, and for the rest what `more` says. */
export const serving =
  (all: readonly Finished[], more: Answer = () => ({ error: { code: 'x', message: 'nobody should ask this' } })): Answer =>
  (asked) => {
    const { path, body } = asked;
    if (path === '/v1/pace') return PACE;
    if (path === '/v1/verify' && body === undefined) return { keys: [], how: '' };
    // Without the example there is only what the page is about.
    if (path.startsWith('/example/')) return { error: { code: 'x', message: 'no example' } };
    for (const { record, events } of all) {
      if (path === `/v1/records/${record.id}`) return record;
      if (path.startsWith(`/v1/records/${record.id}/events`)) return { events, next: null };
    }
    return more(asked);
  };
