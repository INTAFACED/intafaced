/** Puts `src/next/speech/app/jsx.ts` where React makes its elements, so that one place can say the whole app in another language. */
import { fileURLToPath } from 'node:url';

const OURS = fileURLToPath(new URL('../src/next/speech/app/jsx.ts', import.meta.url));

/** @returns {import('vite').Plugin} */
export function oneVoice() {
  return {
    name: 'intafaced-one-voice',
    apply: 'build',
    enforce: 'pre',
    resolveId: {
      filter: { id: /^react\/jsx-runtime$/ },
      handler(_, importer) {
        return importer?.split('?')[0] === OURS ? null : OURS;
      },
    },
  };
}
