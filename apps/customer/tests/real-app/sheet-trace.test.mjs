// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest';
import { installSheetTrace, SESSION_CHANNEL } from './sheet-trace.mjs';

const lines = () => globalThis.__sheetTrace.read().map((line) => line.replace(/^\+\d+ms /, ''));

afterEach(() => {
  globalThis.__sheetTrace?.stop();
  delete globalThis.__sheetTrace;
  document.body.innerHTML = '';
});

function room() {
  const main = document.createElement('main');
  const button = document.createElement('button');
  button.textContent = 'Start authenticator setup';
  main.append(button);
  document.body.append(main);
  return { main, button };
}

test('a press that opens the sheet and a sheet that goes away are both named', async () => {
  const { button } = room();
  installSheetTrace(button, SESSION_CHANNEL);
  button.click();
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', 'Start authenticator setup?');
  document.body.append(dialog);
  dialog.setAttribute('open', '');
  await vi.waitFor(() => expect(lines()).toContain('dialog shown "Start authenticator setup?"'));
  dialog.removeAttribute('open');
  dialog.remove();
  await vi.waitFor(() => expect(lines()).toContain('dialog removed "Start authenticator setup?"'));
  expect(lines()).toEqual([
    'click the button trusted:false disabled:false',
    'dialog added "Start authenticator setup?"',
    'dialog shown "Start authenticator setup?"',
    'dialog hidden "Start authenticator setup?"',
    'dialog removed "Start authenticator setup?"',
    'now: the button is on the page, disabled:false; open dialogs: none; address /',
  ]);
});

test('a room drawn again after the press is named, and nothing opened', async () => {
  const { main, button } = room();
  installSheetTrace(button, SESSION_CHANNEL);
  button.click();
  main.replaceWith(room().main);
  await vi.waitFor(() => expect(lines()).toContain('the button left the page (the room was drawn again)'));
  expect(lines()).toEqual([
    'click the button trusted:false disabled:false',
    'the button left the page (the room was drawn again)',
    'now: the button is gone; open dialogs: none; address /',
  ]);
});

test('another tab’s session message is kept as its type and session id, never the token', async () => {
  const { button } = room();
  installSheetTrace(button, SESSION_CHANNEL);
  const token = `h.${Buffer.from(JSON.stringify({ sid: '33333333-aaaa-4bbb-8ccc-000000000003' })).toString('base64url')}.s`;
  const other = new BroadcastChannel(SESSION_CHANNEL);
  other.postMessage({ type: 'session', session: { accessToken: token, userId: 'u' } });
  other.postMessage({ type: 'logout' });
  await vi.waitFor(() => expect(lines()).toContain('session channel logout'));
  other.close();
  const read = lines();
  expect(read.slice(0, 2)).toEqual(['session channel session 33333333', 'session channel logout']);
  expect(read.join('\n')).not.toContain(token);
});
