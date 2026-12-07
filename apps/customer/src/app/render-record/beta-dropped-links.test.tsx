// @vitest-environment happy-dom
/**
 * Five places in rooms the beta shows, as the beta's build draws them: a link to a room the beta leaves out goes
 * with the words and the bullet or line around it, so nothing points at nothing. The run started in the background
 * (/agents), the Coach's citations (/agents), the compromised checklist's addresses (/uc/safe/compromised), the mule
 * policy's scam report (/help/mule-policy); and the docs index for assistants (/developers/openapi) opens the file
 * itself rather than the app's "No such developer page".
 */
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type JsxRuntime } from '../beta-links';
import { betaRoomList } from '../beta-volt';
import { betaHidden } from '../feature-registry';
import { rooms } from '../navigation';
import betaScreens from '../beta-screens.json';
import { emptyShells, looseWords } from './fixtures/beta-dropped-words';

vi.mock('react/jsx-runtime', async (original) => (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()));
vi.mock('react/jsx-dev-runtime', async (original) =>
  (await import('./fixtures/beta-dropped-words')).markDropped(await original<JsxRuntime>()),
);

/** The service's answers by procedure path. */
let answers: Record<string, unknown> = {};
vi.mock('../../features/session/session', async (original) => {
  const real = await original<Record<string, unknown>>();
  const answer = async (_service: string, procedure: string) =>
    answers[procedure] ?? { ok: false, reason: 'unreachable', message: 'TEST: not answered here' };
  const api = {
    query: answer,
    mutate: answer,
    canWrite: () => true,
    call(record: { module: string; path: string }) {
      return answer(record.module, record.path);
    },
  };
  const session = { api, userId: 'u-test', session: { userId: 'u-test' } };
  return { ...real, useApi: () => api, useSession: () => session };
});
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const list = betaRoomList(betaScreens.rooms, rooms);
let host: HTMLElement;

beforeEach(() => {
  vi.stubGlobal('__BETA_VOLT_ROOMS__', list);
  answers = {};
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  host.remove();
  vi.unstubAllGlobals();
});

async function draw(node: ReactNode) {
  const root = createRoot(host);
  await act(async () => root.render(node));
  for (let i = 0; i < 5; i++) await act(async () => {});
  return root;
}

const leftovers = () => [...looseWords(host.innerHTML), ...emptyShells(host.innerHTML)];

describe("the beta's rooms keep nothing around a link the beta drops (#13313)", () => {
  it("the beta shows these five rooms and hides the three rooms they link to; the Coach's lessons open (#14543)", () => {
    expect(['/agents', '/uc/safe/compromised', '/help/mule-policy', '/developers/openapi'].map(betaHidden)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(['/agents/runs/r-1', '/uc/withdraw/address', '/bank/safety/scam'].map(betaHidden)).toEqual([true, true, true]);
    // A lesson (/academy/:slug) is on the beta with Learn, so the Coach's citations keep their links.
    expect(betaHidden('/academy/intro')).toBe(false);
  });

  it('/agents: a run started in the background reads its id and status, with no dangling "·" before a link that is not there', async () => {
    const { BackgroundRunStart } = await import('../../features/more/AgentRun');
    answers['run.background.start'] = {
      ok: true,
      data: { runId: 'r-1', state: 'running', notice: 'inapp' },
    };
    const root = await draw(
      <BackgroundRunStart sessionId="s-1" task="TEST task" ask="TEST ask" disabled={false} background onBackground={() => {}} />,
    );
    const run = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Run');
    expect(run).toBeDefined();
    await act(async () => run!.click());
    for (let i = 0; i < 3; i++) await act(async () => {});
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toContain('r-1');
    expect(status?.textContent?.trim()).not.toMatch(/·$/);
    expect(leftovers()).toEqual([]);
    root.unmount();
  });

  it('/agents → Coach: each citation keeps its lesson title, so no bullet is empty', async () => {
    const { AgentsSections } = await import('../../features/more/Agents');
    answers['coach.session'] = {
      ok: true,
      data: {
        status: 'grounded',
        kind: 'citation',
        isAdvice: false,
        positionsReferenced: false,
        licensedLibraryImported: true,
        inventedLibrary: false,
        citedCount: 2,
        citations: [
          { slug: 'intro', title: 'TEST lesson one' },
          { slug: 'risk', title: 'TEST lesson two' },
        ],
        userMessageKey: 'agents.error.capability_unavailable',
      },
    };
    const root = await draw(<AgentsSections tab="Coach" onTab={() => {}} />);
    const bullets = [...host.querySelectorAll('li')].map((li) => li.textContent?.trim());
    expect(bullets).toEqual(expect.arrayContaining(['TEST lesson one', 'TEST lesson two']));
    expect(leftovers()).toEqual([]);
    root.unmount();
  });

  it('/uc/safe/compromised: the addresses item says the address book is not in this beta, with no empty line and no "I reviewed" for a page it cannot open', async () => {
    const { Compromised } = await import('../../features/account/Compromised');
    answers['account.compromised.mine'] = {
      ok: true,
      data: {
        case: {
          id: '33333333-3333-4333-8333-333333333333',
          openedAt: '2026-12-01T00:00:00.000Z',
          sessionsEnded: 1,
          keysEnded: 0,
          checklist: [
            { item: 'password', doneAt: null },
            { item: 'addresses', doneAt: null },
          ],
          notes: [],
        },
      },
    };
    const root = await draw(<Compromised />);
    const addresses = host.querySelector('[data-item="addresses"]');
    expect(addresses?.textContent).toContain('Review your withdrawal addresses');
    expect(addresses?.textContent).toContain('not in this beta');
    expect(addresses?.textContent).not.toContain('I reviewed my addresses');
    expect(addresses?.textContent).not.toContain('Remove any address you did not add');
    expect(host.querySelector('[data-item="password"] a[href="/uc/safe#password"]')).not.toBeNull();
    expect(leftovers()).toEqual([]);
    root.unmount();
  });

  it('/help/mule-policy: the report section offers support alone, with no empty bullet and no words about a scam report it cannot open', async () => {
    const { MulePolicyRoom } = await import('../../features/public/help/MulePolicyRoom');
    const root = await draw(<MulePolicyRoom />);
    const report = host.querySelector('[aria-labelledby="mule-report"]');
    expect(report?.textContent).toContain('Tell us through a support request.');
    expect(report?.textContent).not.toMatch(/report the scam/i);
    expect([...(report?.querySelectorAll('li') ?? [])].map((li) => li.textContent?.trim())).toEqual(['Contact support']);
    expect(leftovers()).toEqual([]);
    root.unmount();
  });

  it('/developers/openapi: the docs index for assistants opens the file in its own tab, so the app does not route it to "No such developer page"', async () => {
    const { OpenApiPage } = await import('../../features/developers/DocsPages');
    const root = await draw(<OpenApiPage title="OpenAPI" />);
    const llms = host.querySelector<HTMLAnchorElement>('a[href="/developers/llms.txt"]');
    expect(llms).not.toBeNull();
    // App.tsx followLink leaves an anchor with a target or a download to the browser.
    expect(Boolean(llms!.target) || llms!.hasAttribute('download')).toBe(true);
    root.unmount();
  });
});
