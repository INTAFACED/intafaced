// Raycast's own tool bundles the extension and knows nothing of this repository. What it takes from other packages has to be built first.
import { fileURLToPath } from 'node:url';
import { ensureBuilt } from '../../../tooling/scripts/ensure-built.mjs';

await ensureBuilt(fileURLToPath(new URL('..', import.meta.url)));
