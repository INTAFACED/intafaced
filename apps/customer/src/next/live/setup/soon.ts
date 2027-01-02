/** Begins to carry a setup (`index.ts`) once its file is here. No page waits for it: until then what a hand changes is written down and told after. */
import type { Follow } from '../kept';
import type { SetupDeps } from './index';

export function setupSoon(deps: SetupDeps): { readonly follow: Follow; start(): void } {
  let real: Follow | null = null;
  const until: ((to: Follow) => void)[] = [];
  const tell = (does: (to: Follow) => void): void => void (real ? does(real) : until.push(does));
  return {
    follow: {
      opened: (name, look) => tell((to) => to.opened(name, look)),
      onto: (name, was, next, there) => real?.onto(name, was, next, there) ?? next,
      wrote(name, was, next) {
        const user = deps.userId.read();
        tell((to) => deps.userId.read() === user && to.wrote(name, was, next));
      },
    },
    start() {
      // One that didn't come is no loss for good: this browser keeps everything, and the next visit carries it.
      import('./index').then(
        ({ createSetup }) => {
          const setup = createSetup(deps);
          real = setup.follow;
          for (const does of until.splice(0)) does(real);
          setup.start();
        },
        () => until.splice(0),
      );
    },
  };
}
