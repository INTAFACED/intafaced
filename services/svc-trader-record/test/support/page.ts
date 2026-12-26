/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

/**
 * The page's own script, run in as much of a browser as it needs. What counts here is what a browser does by itself: a file input says that
 * something was chosen only when it is another name than before, and a page that goes back says so.
 */
const read = (name: string): string => readFileSync(new URL(`../../public/${name}`, import.meta.url), 'utf8');

export class Element {
  className = '';
  hidden = false;
  href = '';
  checked = false;
  title = '';
  validity = { badInput: false };
  files: { name: string; size: number; bytes: Buffer }[] = [];
  children: Element[] = [];
  /** How often the page brought it into view. */
  shown = 0;
  readonly dataset: Record<string, string> = {};
  private own = '';
  private typed = '';
  private readonly listeners = new Map<string, ((event: unknown) => unknown)[]>();
  constructor(readonly tag: string) {}
  get value(): string {
    return this.typed;
  }
  set value(text: string) {
    this.typed = text;
    if (text === '') this.files = [];
  }
  get textContent(): string {
    return this.own + this.children.map((child) => child.textContent).join(' ');
  }
  set textContent(text: string) {
    this.children = [];
    this.own = text;
  }
  append(...nodes: (Element | string)[]): void {
    for (const node of nodes) {
      const child = typeof node === 'string' ? new Element('#text') : node;
      if (typeof node === 'string') child.textContent = node;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes: Element[]): void {
    this.textContent = '';
    this.append(...nodes);
  }
  createCaption(): Element {
    const caption = new Element('caption');
    this.children.unshift(caption);
    return caption;
  }
  all(tag: string): Element[] {
    return this.children.flatMap((child) => [...(child.tag === tag ? [child] : []), ...child.all(tag)]);
  }
  querySelector(tag: string): Element | null {
    return this.all(tag)[0] ?? null;
  }
  scrollIntoView(): void {
    this.shown++;
  }
  focus(): void {}
  addEventListener(type: string, listener: (event: unknown) => unknown): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  async fire(type: string): Promise<void> {
    const event = { target: this, preventDefault: () => undefined };
    await Promise.all((this.listeners.get(type) ?? []).map((listener) => listener(event)));
  }
}

export type Answer = (path: string, body: any) => unknown;
export class Page {
  private readonly ids = new Map<string, Element>();
  private readonly window = new Element('window');
  private readonly entries = [''];
  private at = 0;
  /** Puts a finished record on the page, without anybody having asked. */
  readonly show: (record: unknown) => void;

  constructor(answer: Answer, hash = '') {
    for (const [whole, tag, id] of read('index.html').matchAll(/<(\w+)[^>]*\bid="([\w-]+)"[^>]*>/g)) {
      const element = new Element(tag!);
      element.hidden = whole.endsWith(' hidden>');
      this.ids.set(id!, element);
    }
    this.entries[0] = hash;
    const entries = this.entries;
    const now = (): string => entries[this.at]!;
    const location = {
      pathname: '/',
      get hash() {
        return now();
      },
    };
    class FileReader {
      result = '';
      onload = (): void => undefined;
      readAsDataURL(file: { bytes: Buffer }): void {
        this.result = `data:text/csv;base64,${file.bytes.toString('base64')}`;
        queueMicrotask(() => this.onload());
      }
    }
    const context = {
      document: { getElementById: (id: string) => this.ids.get(id) ?? null, createElement: (tag: string) => new Element(tag) },
      addEventListener: (type: string, listener: () => unknown) => this.window.addEventListener(type, listener),
      location,
      history: {
        pushState: (_: unknown, __: string, to: string) => void (entries.splice(this.at + 1, Infinity, to), this.at++),
        replaceState: (_: unknown, __: string, to: string) => void (entries[this.at] = to),
      },
      fetch: async (path: string, options?: { body?: string }) => {
        const given = await answer(path, options?.body === undefined ? undefined : JSON.parse(options.body));
        const isError = typeof given === 'object' && given !== null && 'error' in given;
        return { ok: !isError, json: async () => structuredClone(given) };
      },
      matchMedia: () => ({ matches: false }),
      FileReader,
      crypto: webcrypto,
      setTimeout: (what: () => void) => setTimeout(what, 1),
      console,
    };
    runInContext(read('page.js'), createContext(context));
    this.show = Reflect.get(context, 'show');
  }

  $(id: string): Element {
    const found = this.ids.get(id);
    if (found === undefined) throw new Error(`no #${id} on the page`);
    return found;
  }
  get hash(): string {
    return this.entries[this.at]!;
  }
  /** Opens the box for files and takes one. Nothing is said when it is the name that is there already. */
  async choose(name: string, bytes: Buffer): Promise<void> {
    const input = this.$('file');
    await input.fire('click');
    await this.drop(name, bytes);
  }
  /** Pulls a file onto the box: no click. */
  async drop(name: string, bytes: Buffer): Promise<void> {
    const input = this.$('file');
    const isSame = input.value === name;
    input.value = name;
    input.files = [{ name, size: bytes.length, bytes }];
    if (!isSame) await input.fire('change');
  }
  async ask(address: string, from = '', follow = false): Promise<void> {
    this.$('address').value = address;
    this.$('from').value = from;
    this.$('follow').checked = follow;
    await this.$('ask').fire('submit');
  }
  async back(): Promise<boolean> {
    if (this.at === 0) return false;
    this.at--;
    await this.window.fire('popstate');
    return true;
  }
}
