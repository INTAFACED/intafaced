import { sentence } from '../../../base/assistant-sentence.ts';
export { sentence };
import type { Connector } from '../../../plug/rooms/ai.ts';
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
  test: 'Prepare one test. For 1h use 90 days and ema_cross or sma_cross. For 1m use 2 days and sma_above_hold, which exits only at the stop or end. The owner confirms in Lab.',
  prepare_run: 'Prepare a run of this test with exact limits and end. The owner confirms in the app.',
  prepare_payment:
    'Prepare one USDC draft by handle. For group access include membership with the public offer code, chat, period and free days. Never substitute a direct transfer. No signature or payment.',
  access: 'Show matching words before approval and access to this job afterwards.',
  status:
    'Read owner-shared Lab figures. Say when results lost money after costs and advise against running a losing idea. Unshared results are unknown.',
  watch: 'Read a confirmed stop and its reason. Missing reports are unknown, never proof of safety.',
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

export const job: Connector['job'] = (job, now) => ({
  state:
    job.state !== 'open'
      ? job.state
      : Date.parse(job.until) <= now
        ? 'expired'
        : job.stopped
          ? 'stopped'
          : job.reviewedTest
            ? 'reviewed'
            : job.proposals.length
              ? 'draft'
              : 'connected',
  test: job.proposals.find((p) => p.tool === 'test'),
  limits: job.proposals.find((p) => p.tool === 'prepare_run'),
  payment: job.proposals.find((p) => p.tool === 'prepare_payment'),
});
export const share: Connector['share'] = async (inbox, id, testId) => {
  const r = await inbox.decide({ action: 'share_test', id, testId });
  return r.ok && r.job?.id === id && r.job.results?.some((t) => t.testId === testId) === true;
};
export const read: Connector['read'] = async (lab, idea) => {
  const days = idea.days * 86_400_000;
  const r = await lab.read({ current: true, text: sentence(idea), by: 'words', settings: {} });
  if (!r.ok) return { ok: false, words: r.words };
  const d = r.value;
  if (
    d.cannot ||
    d.assumed.length ||
    d.coin !== idea.market ||
    d.step !== idea.interval ||
    !d.isMoneyNamed ||
    d.money !== idea.money ||
    d.part !== null ||
    !d.rates ||
    d.rates.app === null ||
    d.rates.spread === null ||
    d.from === null ||
    d.from > d.until - days
  )
    return { ok: false, words: d.cannot ?? 'Lab couldn’t match the exact idea and the requested dates. Open Lab to review it.' };

  return { ok: true, draft: d };
};

export { membership } from '../../../base/assistant-membership.ts';
