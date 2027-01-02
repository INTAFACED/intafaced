import vm from 'node:vm';
import { expect, it } from 'vitest';
import { walletPage } from './wallet-page.js';

const owner = `0x${'1'.repeat(40)}`;

/** The page's own script, with a wallet that says yes and a line that breaks when `breaks` says so. */
async function opened(
  address: string,
  { breaks, kept }: { breaks: (path: string) => 'before' | 'after' | null; kept: Map<string, string> },
) {
  const html = await (await fetch(address)).text();
  const script = /<script type="module">([^]*)<\/script>/.exec(html)?.[1] ?? '';
  const parts = new Map(['words', 'go', 'who', 'more'].map((id) => [id, { textContent: '', hidden: true, onclick: null }]));
  const asked: string[] = [];
  const said = new Set<string>();
  const page = { open: true };
  const gone = new Promise<never>(() => undefined);
  const context = {
    location: { pathname: new URL(address).pathname },
    document: { getElementById: (id: string) => parts.get(id) },
    window: {
      ethereum: {
        request: async ({ method }: { method: string }) => {
          if (method === 'eth_requestAccounts') return [owner];
          asked.push(method);
          return '0x22';
        },
      },
    },
    sessionStorage: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) },
    fetch: async (path: string, init?: RequestInit) => {
      if (!page.open) return await gone;
      const when = breaks(path.endsWith('/answer') ? 'answer' : 'ask');
      if (when === 'before') throw new TypeError('Failed to fetch');
      const answer = await fetch(new URL(path, address), init);
      if (when === 'after') throw new TypeError('Failed to fetch');
      return answer;
    },
    // A second of the page is a moment here, and whoever sits at it presses every button it shows.
    setTimeout: (done: () => void) => setTimeout(done, 2),
  };
  void vm.runInNewContext(`(async()=>{${script}})()`, context);
  const presses = setInterval(() => {
    said.add(parts.get('words')?.textContent ?? '');
    const go: { hidden: boolean; onclick: unknown } | undefined = parts.get('go');
    if (page.open && go && !go.hidden && typeof go.onclick === 'function') go.onclick();
  }, 1);
  return { asked, said, close: () => ((page.open = false), clearInterval(presses)) };
}

// Catches: a page that stands still after one broken look, and a wallet that is asked to send a second time because its first answer got lost.
it('goes on after the line broke, and asks the wallet once for each step, over a reload too', async () => {
  for (const lost of ['before', 'after'] as const) {
    let address = '';
    const page = await walletPage({ owner, port: 0, say: (line) => void (address = /http:\S+/.exec(line)?.[0] ?? address) });
    const broken = { ask: 2, answer: 2 };
    const breaks = (path: string) => ((path === 'ask' || path === 'answer') && broken[path]-- > 0 ? lost : null);
    const kept = new Map<string, string>();
    const first = await opened(address, { breaks, kept });
    const send = () => page.ask({ words: 'Deposit 50 USDC', chainId: 42_161, method: 'eth_sendTransaction', params: [] });
    expect(await send()).toBe('0x22');
    expect([...first.said].join('\n')).toContain('nothing is sent twice');
    broken.ask = 3;
    expect(await send()).toBe('0x22');
    expect(first.asked.filter((m) => m === 'eth_sendTransaction')).toHaveLength(2);

    // The wallet sent, the line is gone for good, and the page is loaded again.
    broken.answer = Infinity;
    const third = send();
    while (first.asked.filter((m) => m === 'eth_sendTransaction').length < 3) await new Promise((d) => setTimeout(d, 5));
    await new Promise((d) => setTimeout(d, 20));
    first.close();
    const again = await opened(address, { breaks: () => null, kept });
    expect(await third).toBe('0x22');
    await new Promise((d) => setTimeout(d, 30));
    expect(again.asked).toEqual([]);
    again.close();
    page.close();
  }
});
