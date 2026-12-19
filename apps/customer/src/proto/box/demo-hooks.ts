import { apply, demoSetPositions, getWorld, n } from './store';

export type DemoHooks = {
  closePosition: (symbol?: string) => string | null;
  cancelOrder: (id?: string) => string | null;
  resizePosition: (symbol: string, size: string) => string | null;
  replacePosition: (symbol: string) => string | null;
  nextClose: (answer: 'refuse' | 'unknown') => void;
  message?: (kind: DemoMessage) => void;
};
export type DemoMessage = 'plain' | 'one' | 'two' | 'failed' | 'work' | 'worked' | 'work-failed';

let nextAnswer: 'refuse' | 'unknown' | null = null;
export function takeNextClose(): 'refuse' | 'unknown' | null {
  const answer = nextAnswer;
  nextAnswer = null;
  return answer;
}
let replaced = 1;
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
    resizePosition(symbol, size) {
      const w = getWorld();
      if (!/^\d+(\.\d+)?$/.test(size) || n(size) <= 0n || !w.positions.some((p) => p.symbol === symbol)) return null;
      demoSetPositions(w.positions.map((p) => (p.symbol === symbol ? { ...p, size } : p)));
      return size;
    },
    replacePosition(symbol) {
      const w = getWorld();
      if (!w.positions.some((p) => p.symbol === symbol)) return null;
      replaced += 1;
      const id = `${symbol}#${replaced}`;
      demoSetPositions(w.positions.map((p) => (p.symbol === symbol ? { ...p, id } : p)));
      return id;
    },
    nextClose(answer) {
      nextAnswer = answer;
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
