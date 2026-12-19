import type { Plugin } from 'vite';
import demo from './demo.vite.config';
import { morePositions } from './b-more';

/** Direction B, "One Workspace": the demo world on its own port, so it can run beside the other directions. */
const more: Plugin = {
  name: 'direction-b-more',
  enforce: 'pre',
  configureServer(server) {
    server.middlewares.use(morePositions());
  },
};

export default (env: { mode: string; command: 'serve' | 'build' }) => {
  const own = demo(env) as { plugins?: unknown[]; server?: object };
  return { ...own, plugins: [more, ...(own.plugins ?? [])], server: { ...own.server, port: 47312 } };
};
