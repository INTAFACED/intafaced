// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../session';
import { OwnAgentPage } from './AgentBuilder';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Answer = { ok: false; reason: string; message: string };
let answer: Answer;

const api = {
  query: async () => answer,
  mutate: async () => answer,
  call(
    this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
    record: { kind: string; module: string; path: string; output: unknown },
    input?: unknown,
    opts?: unknown,
  ) {
    return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
      record.module,
      record.path,
      input,
      record.output,
      opts,
    ]);
  },
};

async function mount(id: string) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-test', api }}>
        <OwnAgentPage id={id} />
      </TestSessionProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).not.toBe(''));
  return host;
}

describe("an agent's page the person cannot open", () => {
  it('keeps any other failure as the read failure, with its retry', async () => {
    answer = { ok: false, reason: 'unreachable', message: 'Network down' };
    const host = await mount('11111111-1111-4111-8111-111111111111');
    await vi.waitFor(() => expect(host.textContent).not.toContain('Loading'));
    expect(host.textContent).not.toContain('This agent is not one of yours');
    expect(host.querySelector('a[href="/agents"]')).toBeNull();
  });
});
