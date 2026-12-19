import { mergeConfig, type Plugin, type PluginOption } from 'vite';
import demo from '../demo.vite.config';
import { demoHandler } from './answers';

/**
 * Direction A ("Evolution Pro"): the foundation's demo world, on its own port so it runs beside B and C, with the
 * demo answers that the packaged folder also serves (./answers.ts).
 */
export default (env: { mode: string; command: 'serve' | 'build' }) => {
  const own = demo(env) as { plugins?: PluginOption[] };
  const plugins = (own.plugins ?? [])
    .flat(Infinity as 1)
    .map((p) =>
      p && typeof p === 'object' && 'name' in p && (p as Plugin).name === 'demo-world'
        ? ({ ...(p as Plugin), configureServer: (server) => void server.middlewares.use(demoHandler()) } as Plugin)
        : p,
    );
  return mergeConfig({ ...own, plugins }, { server: { port: 47311, strictPort: true } });
};
