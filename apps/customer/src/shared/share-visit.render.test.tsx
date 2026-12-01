// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createApiClient, type ApiClient } from './api';

const TOKEN = '11111111-1111-4111-8111-111111111111';
import { useShareVisit } from './share-visit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function clientAnswering() {
  const sent: string[] = [];
  const client = createApiClient({
    fetch: async (_url, init) => {
      sent.push(String(init?.body ?? ''));
      return new Response(JSON.stringify({ result: { data: { token: TOKEN, surface: 'promotion', counted: true } } }));
    },
  });
  return { client, sent };
}

function Visit({ api, tag }: { api: ApiClient; tag: string | null }) {
  const visit = useShareVisit(api, tag);
  return <p>{visit.status === 'ready' ? `ready:${visit.data.token}` : visit.status}</p>;
}

it('says none without a tag and sends nothing', async () => {
  const { client, sent } = clientAnswering();
  await act(async () => root.render(<Visit api={client} tag={null} />));
  expect(host.textContent).toBe('none');
  expect(sent).toEqual([]);
});

it('counts a tag once per browser session, across a remount and a new client', async () => {
  const first = clientAnswering();
  act(() => root.render(<Visit api={first.client} tag="tag-once" />));
  expect(host.textContent).toBe('loading');
  await act(async () => {});
  expect(host.textContent).toBe(`ready:${TOKEN}`);
  act(() => root.unmount());
  root = createRoot(host);
  const second = clientAnswering();
  await act(async () => root.render(<Visit api={second.client} tag="tag-once" />));
  expect(host.textContent).toBe(`ready:${TOKEN}`);
  expect(first.sent).toHaveLength(1);
  expect(second.sent).toEqual([]);
  expect(first.sent[0]).toContain('"tag":"tag-once"');
  expect(first.sent[0]).toMatch(/"sessionKey":"[A-Za-z0-9_-]{16,64}"/);
});
