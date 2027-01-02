/* oxlint-disable typescript/no-explicit-any -- what a browser's tree gives back has no type here */
import { build } from 'esbuild';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { until } from '@intafaced/feature-test-kit';
import { Window } from 'happy-dom';
import type { PrivateKeyAccount } from 'viem';

/**
 * The page as a person meets it: the real script in a browser's tree, in front of a real server. The wallets sign as those of the practice do.
 * What counts is what stands on the screen, what was signed, and what the network then says.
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
      // The colours come from the app when the page is made. Nothing here depends on them.
      name: 'without the look',
      setup(b) {
        b.onResolve({ filter: /^made:look$/ }, ({ path }) => ({ path, namespace: 'made' }));
        b.onLoad({ filter: /.*/, namespace: 'made' }, () => ({ contents: `export const LOGO_PATH = ''; export const TINT = {};` }));
      },
    },
  ],
});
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
  'Event',
] as const;
const OURS = ['fetch', 'matchMedia', 'addEventListener', 'crypto', 'setTimeout'] as const;
const run = new Function(...NAMES, ...OURS, `return (async () => {${script!.text}\n})()`);

const WHO = ['test wallet', 'second test wallet'];

export class Page {
  readonly window: Window;
  /** What was signed as an approval, by which wallet. */
  readonly signed: { readonly by: string; readonly data: any }[] = [];
  /** What the last button put on the clipboard. */
  copied = '';
  private isOpen = true;
  private constructor(
    private readonly url: string,
    path: string,
  ) {
    this.window = new Window({ url: url + path });
  }

  /** `wallets`: those that this browser has, the firm's first. None for somebody who only opens a link. */
  static async open(
    url: string,
    { path = '/desk', wallets = [], sameBrowserAs }: { path?: string; wallets?: readonly PrivateKeyAccount[]; sameBrowserAs?: Page } = {},
  ) {
    const page = new Page(url, path);
    const { window } = page;
    // Closed and opened again, a browser keeps this and nothing else.
    for (const [key, value] of Object.entries(sameBrowserAs?.window.localStorage ?? {})) window.localStorage.setItem(key, String(value));
    window.document.body.innerHTML = '<div class="glass" id="app"></div>';
    window.HTMLElement.prototype.scrollIntoView = () => undefined;
    Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (text: string) => void (page.copied = text) } });
    if (wallets.length > 0) Object.assign(window, { standIn: page.standIn(wallets) });
    const ours = [
      (to: string, init?: RequestInit) => fetch(page.url + to, init),
      () => ({ matches: true, addEventListener: () => undefined }),
      window.addEventListener.bind(window),
      webcrypto,
      // The page looks again every second or three. Here it need not wait that long, and once it is closed it does nothing more.
      // What takes longer keeps its time: a message that is gone after 150 ms is missed whenever the machine stands still that long.
      (what: () => void, ms = 0) => setTimeout(() => page.isOpen && what(), ms > 3_000 ? ms : Math.min(ms, 150)),
    ];
    await run(...NAMES.map((name) => Reflect.get(window, name)), ...ours);
    return page;
  }
  private standIn(wallets: readonly PrivateKeyAccount[]) {
    let chosen = wallets[0]!;
    const request = async ({ method, params = [] }: { method: string; params?: any[] }) => {
      if (method === 'eth_requestAccounts') return [chosen.address];
      if (method === 'eth_chainId') return '0x14a34';
      if (method === 'personal_sign') return chosen.signMessage({ message: { raw: params[0] } });
      if (method !== 'eth_signTypedData_v4') throw new Error(`the page asked the wallet for ${method}`);
      const data = JSON.parse(params[1]);
      this.signed.push({ by: chosen.address, data });
      return chosen.signTypedData(data);
    };
    const use = (address?: string): void => void (chosen = wallets.find((w) => w.address === address) ?? wallets[0]!);
    return { provider: { request }, use, accounts: wallets.map(({ address }, i) => ({ who: WHO[i], address })) };
  }

  /** What stands there, without the breaks between its parts. */
  text(selector = '#app'): string {
    return this.all(selector)
      .map((e) => e.textContent)
      .join(' | ')
      .replaceAll(/\s+/g, ' ');
  }
  all(selector: string): any[] {
    return [...this.window.document.querySelectorAll(selector)];
  }
  get path(): string {
    const { pathname, hash } = this.window.location;
    return pathname + hash;
  }
  /** Waits until it is there, and gives it. */
  async until<T>(what: string, look: () => T | null | undefined | false): Promise<T> {
    const isThere = (found: T | null | undefined | false): found is T => Boolean(found);
    return until(what, look, { good: isThere, seconds: 60, everyMs: 10, told: () => `On the page: ${this.text().slice(0, 2_000)}` });
  }
  /** Waits until these words stand there. */
  sees(words: string | RegExp, selector?: string): Promise<true | null> {
    return this.until(
      String(words),
      () => (typeof words === 'string' ? this.text(selector).includes(words) : words.test(this.text(selector))) || null,
    );
  }
  /** Presses the first button with these words, as soon as there is one that can be pressed. */
  async press(words: string): Promise<void> {
    const button = await this.until(`a button "${words}"`, () =>
      this.all('button').find((b) => !b.disabled && !b.closest('[hidden]') && b.textContent.includes(words)),
    );
    button.click();
  }
  async fill(selector: string, value: string, nth = 0): Promise<void> {
    const field = await this.until(`a field ${selector}`, () => this.all(selector)[nth]);
    field.value = value;
    field.dispatchEvent(new this.window.Event('input', { bubbles: true }));
  }
  async close(): Promise<void> {
    this.isOpen = false;
    await this.window.happyDOM.close();
  }
}
