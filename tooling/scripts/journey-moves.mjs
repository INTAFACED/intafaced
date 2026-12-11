export const BETA_MOVES = 'beta moves';
const DIRECT = ['goto', 'reload', 'goBack', 'goForward'];

export function makeMoves(customer) {
  const pages = new Set();
  let now = null;
  const where = (url) => {
    try {
      if (!customer(url)) return { path: null, typed: false };
      const u = new URL(url);
      return { path: u.pathname.replace(/\/+$/, '') || '/', typed: Boolean(u.search || u.hash) };
    } catch {
      return { path: null, typed: false };
    }
  };
  return {
    watch(page) {
      if (pages.has(page)) return;
      pages.add(page);
      const state = { last: null, direct: 0, typed: false };
      const entered = (name, args) => {
        const at = where(page.url());
        if (name === 'goto') state.typed = /[?#]/.test(String(args[0] ?? ''));
        else if (name !== 'reload') state.typed = at.typed;
        state.last = state.typed ? null : at.path;
      };
      entered('watch', []);
      for (const name of DIRECT) {
        const own = page[name];
        if (typeof own !== 'function') continue;
        page[name] = async (...args) => {
          state.direct += 1;
          try {
            return await own.apply(page, args);
          } finally {
            state.direct -= 1;
            try {
              if (!state.direct) entered(name, args);
            } catch {
            }
          }
        };
      }
      page.on('close', () => {
        pages.delete(page);
        state.last = null;
      });
      page.on('framenavigated', (frame) => {
        try {
          if (frame !== page.mainFrame() || state.direct) return;
          const { path } = where(frame.url());
          if (state.typed) return;
          if (now && state.last && path && state.last !== path) now.add(JSON.stringify([state.last, path]));
          state.last = path;
        } catch {
        }
      });
    },
    begin() {
      now = new Set();
      return now;
    },
    end(seen) {
      if (now === seen) now = null;
      return seen.size ? { type: BETA_MOVES, description: JSON.stringify([...seen].sort().map((m) => JSON.parse(m))) } : null;
    },
  };
}
