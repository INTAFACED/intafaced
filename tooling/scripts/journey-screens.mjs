import { STACK_PORTS } from './local-test-facts.mjs';

export const BETA_SCREENS = 'beta screens';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
/** Whether an address is the customer app of this stack. */
export function servesCustomer(url) {
  try {
    const u = new URL(String(url));
    return u.port === String(STACK_PORTS.customer) && LOOPBACK.has(u.hostname);
  } catch {
    return false;
  }
}

export function makeScreens(customer) {
  const pages = new Map();
  let file = null;
  let now = null;
  const own = (page) => {
    const owner = pages.get(page);
    return owner == null || owner === file;
  };
  const note = (page, url) => {
    try {
      if (now && own(page) && customer(url)) now.add(new URL(url).pathname);
    } catch {}
  };
  return {
    enter(next) {
      file = next ?? null;
    },
    watch(page, owner = null) {
      if (pages.has(page)) return;
      pages.set(page, owner ?? null);
      note(page, page.url());
      page.on('close', () => pages.delete(page));
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) note(page, frame.url());
      });
    },
    begin() {
      now = new Set();
      for (const page of pages.keys()) if (!page.isClosed()) note(page, page.url());
      return now;
    },
    end(seen) {
      if (now === seen) now = null;
      return seen.size ? { type: BETA_SCREENS, description: JSON.stringify([...seen].sort()) } : null;
    },
  };
}

export function makeFileContexts() {
  const owners = new WeakMap();
  const open = new Set();
  return {
    opened(context, file) {
      if (!file || owners.has(context)) return;
      owners.set(context, file);
      open.add(context);
      context.on('close', () => open.delete(context));
    },
    ownerOf(context) {
      return owners.get(context) ?? null;
    },
    async enter(file, close) {
      const left = [...open].filter((context) => owners.get(context) !== file);
      for (const context of left) {
        open.delete(context);
        try {
          await close(context);
        } catch {}
      }
      return left.length;
    },
  };
}
