import { apply, getWorld, n } from './store';

export type DemoHooks = {
  closePosition: (symbol?: string) => string | null;
  cancelOrder: (id?: string) => string | null;
};
type DemoWindow = { __demoWorld?: boolean; __demo?: DemoHooks };

export function installDemoHooks(win: DemoWindow): boolean {
  if (!win.__demoWorld || win.__demo) return false;
  win.__demo = {
    closePosition(symbol) {
      const p = getWorld().positions.find((x) => symbol === undefined || x.symbol === symbol);
      if (!p) return null;
      apply.close(p.symbol, 'all', n(p.margin) + n(p.unrealisedPnl), 0n);
      return p.symbol;
    },
    cancelOrder(id) {
      const o = getWorld().orders.find((x) => id === undefined || x.id === id);
      if (!o) return null;
      apply.cancel(o.id);
      return o.id;
    },
  };
  return true;
}
