import base from './vite.config.ts';
export default async (env) => {
  const c = typeof base === 'function' ? await base(env) : base;
  c.build = { ...c.build, minify: false, cssMinify: false, outDir: process.env.X10_OUT, emptyOutDir: true };
  return c;
};
