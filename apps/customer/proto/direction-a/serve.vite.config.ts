import { defineConfig } from 'vite';

/** The demo world reads files from the repository; in the built folder they lie beside serve.mjs. */
const filesBeside = {
  name: 'files-beside',
  enforce: 'pre' as const,
  transform: (code: string) =>
    code.includes('../../../../')
      ? code.replace(/'(?:\.\.\/){4}(?:tooling\/shots\/(recording\/)|services\/svc-support\/drizzle\/)/g, "'./$1")
      : undefined,
};

export default defineConfig({
  publicDir: false,
  plugins: [filesBeside],
  ssr: { noExternal: true },
  build: {
    ssr: 'proto/direction-a/serve.ts',
    target: 'node22',
    emptyOutDir: false,
    rolldownOptions: { output: { entryFileNames: 'serve.mjs' } },
  },
});
