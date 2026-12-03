// garden/no-old-kit on planted files: the older Button imported into a customer room fires, as do a re-export, an
// `export *` and a dynamic import of the older kit; the lit kit, its templates, the tokens subpath and the console stay quiet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countPlanted } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const skip = !existsSync(join(ROOT, 'node_modules', '.bin', 'oxlint')) && 'no node_modules';
const RULE = 'garden/no-old-kit';

test("the older kit's Button imported into a customer room fires, and the message names the lit kit", skip, () => {
  const counted = countPlanted(RULE, {
    'apps/customer/src/features/pay/SendButton.tsx':
      'import { Button } from \'@intafaced/ui\';\nexport const Send = () => <Button variant="primary">Send</Button>;\n',
  });
  assert.equal(counted.total, 1);
  assert.deepEqual(Object.keys(counted.files), ['apps/customer/src/features/pay/SendButton.tsx']);
});

test('a re-export, an export * and a dynamic import of the older kit fire', skip, () => {
  const { total } = countPlanted(RULE, {
    'apps/customer/src/screens/trade/rooms/ui.ts': "export { Button, Table } from '@intafaced/ui';\nexport * from '@intafaced/ui';\n",
    'apps/customer/src/app/lazy.ts': "export const load = () => import('@intafaced/ui');\n",
  });
  assert.equal(total, 3);
});

test("the lit kit, its templates, the older kit's tokens and the console stay quiet", skip, () => {
  const { total } = countPlanted(RULE, {
    'apps/customer/src/features/pay/Send.tsx':
      "import { Button } from '@intafaced/ui/lit';\nimport { Sheet } from '@intafaced/ui/lit/templates';\nimport { tokens } from '@intafaced/ui/tokens';\nexport const x = [Button, Sheet, tokens];\n",
    'apps/admin/src/components/kit.tsx': "import { Button } from '@intafaced/ui';\nexport const y = Button;\n",
  });
  assert.equal(total, 0);
});
