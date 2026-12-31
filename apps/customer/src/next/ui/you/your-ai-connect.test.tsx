// @vitest-environment happy-dom
/** Connecting one's own assistant: one file, one line, one look at six words, on whichever device they have at hand. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AssistantInbox, AssistantInvite } from '../../plug/person.ts';
import { commandOf, Connect } from './your-ai-connect.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const NOW = Date.parse('2026-12-31T06:00:00Z');
const id = '7a1c8a52-5a0f-4a63-9c1e-0b6d1a2f3e4d';
const code = 'k'.repeat(43);
const open = (pairing: string | null = null): AssistantInvite => ({ id, until: new Date(NOW + 300_000).toISOString(), pairing });
let root: Root, box: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
});
function inboxOf() {
  const save = vi.fn();
  const decide = vi.fn<AssistantInbox['decide']>(async () => ({ ok: true, job: null }));
  const matching = vi.fn((invite: string, pairing: string) =>
    invite === id && pairing === code ? 'abacus ember fjord gravel lagoon otter' : 'wrong',
  );
  const inbox: AssistantInbox = {
    owner: 'u1',
    now: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    pairing: async () => ({ matching, begin: async () => ({ id, file: 'intafaced-7a1c8a52.mjs', save }) }),
    decide,
  };
  return { inbox, save, decide };
}
const draw = (inbox: AssistantInbox, invite?: AssistantInvite, now = NOW) =>
  act(async () => root.render(<Connect inbox={inbox} invite={invite} now={now} />));
const press = (name: string) => act(async () => [...box.querySelectorAll('button')].find((one) => one.textContent === name)?.click());

it('saves a file, gives one line to paste, and connects only what shows the six words', async () => {
  const { inbox, save, decide } = inboxOf();
  await draw(inbox);
  await press('Connect an assistant');
  expect(save).toHaveBeenCalledTimes(1);
  await draw(inbox, open());
  expect(box.querySelector('code')?.textContent).toBe(commandOf('claude', 'intafaced-7a1c8a52.mjs'));
  expect(box.textContent).not.toContain('They match');
  await draw(inbox, open(code));
  expect([...box.querySelectorAll('li')].map((one) => one.textContent)).toEqual(['abacus', 'ember', 'fjord', 'gravel', 'lagoon', 'otter']);
  expect(decide).not.toHaveBeenCalled();
  await press('They match. Connect');
  expect(decide).toHaveBeenCalledWith({ action: 'pair', pairing: code, invite: id, until: new Date(NOW + 3_600_000).toISOString() });
  await draw(inbox);
  expect(box.textContent).toContain('Connected for one job');
  expect(box.querySelector('code')).toBeNull();
});
it('compares on another device too, and connects nothing when the words differ', async () => {
  const { inbox, decide } = inboxOf();
  await draw(inbox, open());
  expect(box.textContent).toContain('waiting for your assistant');
  await draw(inbox, open(code));
  expect(box.querySelectorAll('li')).toHaveLength(6);
  await press('They don’t match');
  expect(box.textContent).toContain('Not connected');
  expect(box.querySelectorAll('li')).toHaveLength(0);
  expect(box.textContent).not.toContain('They match');
  expect(decide).not.toHaveBeenCalled();
});
it('offers a new file once the five minutes are over', async () => {
  const { inbox } = inboxOf();
  await draw(inbox);
  await press('Connect an assistant');
  await draw(inbox, open(code), NOW + 300_001);
  expect(box.textContent).toContain('That file has run out');
  expect(box.textContent).not.toContain('They match');
});
it('says nothing about an old file once the phone has connected the assistant', async () => {
  const { inbox } = inboxOf();
  await draw(inbox);
  await press('Connect an assistant');
  await draw(inbox, open(code));
  await draw(inbox, undefined, NOW + 60_000);
  expect(box.textContent).toBe('Connect an assistant');
});
it('writes one line for each program, with the file and nothing secret', () => {
  expect(commandOf('claude', 'intafaced-7a1c8a52.mjs')).toBe(
    'claude mcp add intafaced-7a1c8a52 -- node "$HOME/Downloads/intafaced-7a1c8a52.mjs" && claude "Show my INTAFACED connection words"',
  );
  expect(commandOf('codex', 'intafaced-7a1c8a52.mjs')).toMatch(/^codex mcp add .* && codex "/);
  expect(commandOf('other', 'intafaced-7a1c8a52.mjs')).toBe('node "$HOME/Downloads/intafaced-7a1c8a52.mjs"');
});
