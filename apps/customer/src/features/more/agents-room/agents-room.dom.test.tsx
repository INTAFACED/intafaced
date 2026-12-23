// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { TestWalletProvider } from '../../protocol/wallet/WalletProvider';
import { TestSessionProvider } from '../../session';
import { AgentsRoom } from './AgentsRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let answers: Record<string, unknown> = {};

const answer = async (path: string, input?: unknown) =>
  (typeof answers[path] === 'function' ? answers[path](input) : answers[path]) ?? {
    ok: false,
    reason: 'unreachable',
    message: 'TEST: not answered here',
  };
const api = {
  canWrite: () => true,
  call: (record: { path: string }, input?: unknown) => answer(record.path, input),
  query: (_: string, path: string) => answer(path),
  rest: (path: string) => answer(path),
};

let host: HTMLElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  answers = {};
});

async function draw(wallet: Parameters<typeof TestWalletProvider>[0]['value'] = {}) {
  host = document.createElement('div');
  document.body.append(host);
  await act(async () =>
    createRoot(host!).render(
      <TestSessionProvider value={{ userId: 'u-test', api }}>
        <TestWalletProvider value={wallet}>
          <AgentsRoom />
        </TestWalletProvider>
      </TestSessionProvider>,
    ),
  );
  for (let i = 0; i < 3; i++) await act(async () => {});
  return host;
}

describe('#15111: /agents is drawn in the app design system', () => {
  // Catches: /agents falling back to the old kit. The journeys read its words and roles, which both looks carry, not the app scope.
  it('each stored agent is a row of the app system, and a parked one keeps its open key off with the blocker named in its Details', async () => {
    answers = {
      'agent.catalogue': {
        ok: true,
        data: [
          { agentId: 'navigator', name: null, purpose: null, enabled: true, version: 1 },
          { agentId: 'portfolio', name: null, purpose: null, enabled: true, version: 1 },
        ],
      },
      'own.list': { ok: true, data: [] },
      'own.shared_with_me': { ok: true, data: [] },
      'log.mine': { ok: true, data: [] },
    };
    const page = await draw();
    const scope = page.querySelector('[data-system="app"]');
    expect(scope?.querySelector('h1')?.textContent).toBe('Agents');
    const cards = [...scope!.querySelectorAll('article')];
    expect(cards.map((card) => card.querySelector('h3')?.textContent)).toEqual(['Navigator', 'Portfolio planner']);
    expect(scope!.querySelector('.lt-region, .lt-table')).toBeNull();
    const press = (within: Element, words: string) =>
      [...within.querySelectorAll('button')].find((button) => button.textContent === words)!;
    await act(async () => press(cards[1]!, 'Details').click());
    const open = press(page.querySelector('dialog')!, 'Open a session');
    expect(open.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(open.getAttribute('aria-describedby')!)?.textContent).toContain('No session can be opened');
  });

  // Catches: a panel of /agents left loading, or its retry key lost, when its read fails; the journeys run with every read answered.
  it("a read that failed shows the app system's message with Try again, and nothing is left loading", async () => {
    const page = await draw();
    const failures = [...page.querySelectorAll('[data-system="app"] [data-testid="failure"]')];
    expect(failures).toHaveLength(5);
    for (const failure of failures) expect(failure.querySelector('.app-fail button')?.textContent).toBe('Try again');
    expect(page.querySelector('[aria-busy="true"]')).toBeNull();
  });

  // Catches: a person who types a cap and a first move for an account the venue won't open for their wallet yet.
  it.each([
    [{ status: 'connected', address: '0x00000000000000000000000000000000000000AA' }, 'It counts 40.5 USD for your wallet', 0],
    [{ status: 'disconnected', address: null }, 'Connect your wallet to see how much it counts for yours.', 0],
    [null, null, 2],
  ] as const)('Connect your assistant says the traded volume a venue wants instead of its fields (%j)', async (wallet, words, fields) => {
    answers = {
      '/venue/status': { ok: true, data: { enabled: true, available: true, chainId: 84532 } },
      '/venue/agent-accounts/terms': {
        ok: true,
        data: {
          ceiling: '1000',
          asset: 'USDC',
          agentPermission: { venue: 'TEST venue', reach: 'own_account_only' },
          subAccountVolume: wallet ? '100000' : null,
        },
      },
      '/venue/agent-accounts/opening': { ok: true, data: { volumeRule: { needed: '100000', traded: '40.5', met: false } } },
    };
    const page = await draw(wallet ?? {});
    await act(async () => page.querySelector<HTMLAnchorElement>('a[href="/agents/connect"]')!.click());
    for (let i = 0; i < 6; i++) await act(async () => {});
    const sheet = page.querySelector('dialog')!;
    const rule = sheet.querySelector('[data-testid="agents-connect__volume"]')?.textContent ?? null;
    if (words) expect(rule).toContain(`at least 100,000 USD there. ${words}`);
    else expect(rule).toBeNull();
    expect(sheet.querySelectorAll('input')).toHaveLength(fields);
  });

  // Catches: Pause all leaving an agent running, or pausing one twice: each running agent gets one pause, then the key resumes.
  it('Pause all pauses every running agent once, and then offers to resume them', async () => {
    const own = (id: string, template: string) => ({ id, template, name: '', state: 'draft', version: 1 });
    const status = { a: 'active', b: 'paused' } as Record<string, string>;
    const paused: unknown[] = [];
    answers = {
      'own.list': { ok: true, data: [own('a', 'grid-trader'), own('b', 'dca-buyer')] },
      'own.status': (input: { id: string }) => ({ ok: true, data: { status: status[input.id] } }),
      'own.pause': (input: { id: string; paused: boolean }) => {
        paused.push(input);
        status[input.id] = input.paused ? 'paused' : 'active';
        return { ok: true, data: { status: status[input.id] } };
      },
    };
    const page = await draw();
    const press = (words: string) => [...page.querySelectorAll('button')].find((button) => button.textContent === words)!;
    expect(press('Pause all'), 'a Pause all key').toBeTruthy();
    await act(async () => press('Pause all').click());
    for (let i = 0; i < 3; i++) await act(async () => {});
    expect(paused).toEqual([{ id: 'a', paused: true }]);
    expect(page.textContent).toContain('Grid trader');
    expect(press('Resume all')).toBeTruthy();
  });

  // Catches: the only ways to /agents/new and /agents/connect being buttons, so no link reaches either room and the count
  // drops every step on them (Real-app journeys run 25017). A plain click still opens the drawn sheet, in place.
  it('New agent and Connect your assistant are links to their rooms, and a click opens their sheet', async () => {
    const page = await draw();
    const links = (href: string) => [...page.querySelectorAll<HTMLAnchorElement>(`a[href="${href}"]`)];
    expect(links('/agents/new').map((link) => link.textContent)).toEqual(['New agent']);
    expect(links('/agents/new')[0]!.closest('[role="group"]')).toBe(
      links('/agents/connect')
        .find((link) => link.textContent === 'Assistant')
        ?.closest('[role="group"]'),
    );
    expect(links('/agents/connect').map((link) => link.textContent)).toContain('Assistant');
    for (const [href, title] of [
      ['/agents/new', 'New agent'],
      ['/agents/connect', 'Connect your assistant'],
    ] as const) {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      await act(async () => links(href)[0]!.dispatchEvent(click));
      expect(click.defaultPrevented).toBe(true);
      expect(page.querySelector('dialog')?.textContent).toContain(title);
    }
  });
});
