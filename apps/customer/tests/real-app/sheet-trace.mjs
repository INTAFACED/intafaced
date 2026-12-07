/**
 * What became of a sheet a button should open, named in a step's failure: whether the press
 * landed on the button and while it was enabled, whether a dialog was ever added, opened, closed or removed, whether the
 * room was drawn again (the pressed button left the page), whether the address changed, and what the session channel
 * carried between tabs. It records in the page and asserts nothing: a step keeps every check it had. No token is read:
 * a channel message is kept as its type and the session id's first 8 characters.
 */

/** In the page: starts recording around `button` on `window.__sheetTrace`. Runs in the browser, so it uses nothing else here. */
function install(button, channelName) {
  const started = performance.now();
  const events = [];
  const at = () => Math.round(performance.now() - started);
  const name = (el) => el.getAttribute('aria-label') ?? el.querySelector('h2')?.textContent?.trim() ?? '(unnamed)';
  const push = (text) => events.length < 200 && events.push(`+${at()}ms ${text}`);
  const onClick = (event) => {
    const target = event.target instanceof Element ? event.target.closest('button') : null;
    if (target)
      push(
        `click ${target === button ? 'the button' : JSON.stringify(target.textContent?.trim().slice(0, 40))} trusted:${event.isTrusted === true} disabled:${target.disabled}`,
      );
  };
  const onDialog = (kind) => (event) => {
    if (event.target instanceof HTMLDialogElement) push(`dialog ${kind} ${JSON.stringify(name(event.target))}`);
  };
  const onClose = onDialog('close');
  const onCancel = onDialog('cancel');
  document.addEventListener('click', onClick, true);
  document.addEventListener('close', onClose, true);
  document.addEventListener('cancel', onCancel, true);
  const dialogs = (nodes) =>
    [...nodes].flatMap((node) => (node instanceof Element ? (node.matches('dialog') ? [node] : [...node.querySelectorAll('dialog')]) : []));
  let buttonHere = true;
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.target instanceof HTMLDialogElement && record.attributeName === 'open')
          push(`dialog ${record.target.open ? 'shown' : 'hidden'} ${JSON.stringify(name(record.target))}`);
        continue;
      }
      for (const d of dialogs(record.addedNodes)) push(`dialog added ${JSON.stringify(name(d))}`);
      for (const d of dialogs(record.removedNodes)) push(`dialog removed ${JSON.stringify(name(d))}`);
    }
    if (buttonHere && !button.isConnected) {
      buttonHere = false;
      push('the button left the page (the room was drawn again)');
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  const onNavigate = (event) => push(`address ${new URL(event.destination.url).pathname} (${event.navigationType})`);
  globalThis.navigation?.addEventListener('navigate', onNavigate);
  const sid = (session) => {
    try {
      return JSON.parse(atob(session.accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sid.slice(0, 8);
    } catch {
      return '?';
    }
  };
  const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(channelName);
  if (channel)
    channel.onmessage = (event) => {
      const data = event.data ?? {};
      push(`session channel ${data.type ?? '?'}${data.session ? ` ${sid(data.session)}` : ''}`);
    };
  globalThis.__sheetTrace = {
    read() {
      const open = [...document.querySelectorAll('dialog')].filter((d) => d.open).map(name);
      return [
        ...events,
        `now: the button ${button.isConnected ? `is on the page, disabled:${button.disabled}` : 'is gone'}; open dialogs: ${open.length ? open.map((n) => JSON.stringify(n)).join(', ') : 'none'}; address ${location.pathname}`,
      ];
    },
    stop() {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('close', onClose, true);
      document.removeEventListener('cancel', onCancel, true);
      observer.disconnect();
      globalThis.navigation?.removeEventListener('navigate', onNavigate);
      channel?.close();
    },
  };
}

/** The session channel's name, as the app opens it (`SESSION_CHANNEL` in apps/customer/src/features/session/session-restore.ts). */
export const SESSION_CHANNEL = 'ifc-session';

/** Starts recording around the button `locator` finds; `read()` gives the lines so far, `stop()` stops. Never throws. */
export async function traceSheet(locator) {
  const page = locator.page();
  const installed = await locator
    .evaluate(install, SESSION_CHANNEL)
    .then(() => true)
    .catch((err) => `not recorded: ${err.message.split('\n')[0]}`);
  return {
    async read() {
      if (installed !== true) return installed;
      const lines = await page
        .evaluate(() => globalThis.__sheetTrace?.read() ?? ['the page was replaced, so its record went with it'])
        .catch((err) => [`not readable: ${err.message.split('\n')[0]}`]);
      return lines.length ? lines.join('\n') : 'nothing happened';
    },
    async stop() {
      if (installed === true) await page.evaluate(() => globalThis.__sheetTrace?.stop()).catch(() => undefined);
    },
  };
}

export { install as installSheetTrace };
