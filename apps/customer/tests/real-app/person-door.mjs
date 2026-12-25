import path from 'node:path';

import { ROOT } from './stack.mjs';

export const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
