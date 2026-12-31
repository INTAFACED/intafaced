import { z } from 'zod';
import { assistantProposal } from '@intafaced/contracts/identity-assistant-procedures';
import template from './connector.mjs?raw';

const words = (
  'amber apple arch arrow atlas beach birch blue boat breeze bridge brook brown cabin cloud coral ' +
  'crane dawn delta dune eagle earth ember fern field flame forest frost garden gold grape green ' +
  'harbor hill honey island jade kite lake leaf lemon light lily maple moon moss oak ocean ' +
  'olive orchid pearl pine plum pond rain reef river rose sand silver sky stone sun wave'
).split(' ');
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export function matching(code: string): string {
  return code
    .slice(0, 6)
    .split('')
    .map((c) => words[alphabet.indexOf(c)])
    .join(' ');
}
const descriptions = {
  test: 'Prepare one 90-day test in Lab. The owner confirms before testing.',
  prepare_run: 'Prepare a run of this test with exact limits and end. The owner confirms in the app.',
  prepare_payment: 'Prepare a one-time USDC payment by handle. Never pays.',
  access: 'Show matching words before approval and access to this job afterwards.',
  status: 'Read this job only. Saved proposals are not receipts.',
  watch: 'Read the current job. A connection alone cannot deliver alerts.',
};
const tools = Object.entries(descriptions).map(([name, description]) => {
  const schema = assistantProposal.options.find((o) => o.shape.tool.value === name);
  const shape = schema ? Object.fromEntries(Object.entries(schema.shape).filter(([key]) => key !== 'tool')) : {};
  return {
    name,
    description,
    inputSchema: z.toJSONSchema(z.strictObject(shape)),
    annotations: { readOnlyHint: !schema, idempotentHint: true, destructiveHint: false, openWorldHint: false },
  };
});
export function download(invite: string) {
  const origin = window.location.origin;
  if (window.location.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)) return false;
  const source = template.replace(/['"]__SETTINGS__['"]/, () => JSON.stringify({ origin, invite, words, tools }));
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  link.href = url;
  link.download = 'intafaced-' + invite + '.mjs';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return true;
}
