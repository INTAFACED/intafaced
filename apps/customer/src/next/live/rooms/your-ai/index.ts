import { sentence } from '../../../base/assistant-sentence.ts';
export { sentence };
import type { AssistantInbox } from '../../../plug/person.ts';
import type { Connector, Invitation } from '../../../plug/rooms/ai.ts';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import template from './connector.mjs?raw';
import { tools } from './tools.ts';
import { words } from './words.ts';

/** What the person compares: six words over the whole key and this one invitation. The connector works out the same six from its own key. */
export function matching(invite: string, pairing: string): string {
  const sum = BigInt('0x' + bytesToHex(sha256(utf8ToBytes(`assistant-pairing/v1\n${invite}\n${pairing}`)))) >> 190n;
  return [55n, 44n, 33n, 22n, 11n, 0n].map((bits) => words[Number((sum >> bits) & 2047n)]).join(' ');
}
const text = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
/** The whole connector as text. It holds the secret, so it goes into the person's download and nowhere else. */
export const connector = (origin: string, invite: string, secret: string) =>
  template.replace(/['"]__SETTINGS__['"]/, () => JSON.stringify({ origin, invite, secret, words, tools }));
/** Well formed and signed by nobody: the service says no to it and does nothing. */
const NOBODY = JSON.stringify({ pairing: 'A'.repeat(43), at: 1, body: '{}', signature: 'A'.repeat(86) });
/**
 * Asks at the connector's own door, as the connector does: without anything of this browser's sign-in. The service itself never answers with a
 * redirect, so one can only come from a login that stands in front of it, and no program gets past that.
 */
export const way: Connector['way'] = async () => {
  try {
    const answer = await fetch('/api/identity/trpc/assistant.ask', {
      method: 'POST',
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
      headers: { 'content-type': 'application/json' },
      body: NOBODY,
    });
    return answer.type === 'opaqueredirect' ? 'shut' : answer.ok ? 'open' : 'unread';
  } catch {
    return 'unread';
  }
};
/**
 * Opens an invitation that only the file it saves can answer. The service gets the hash of the secret, and neither the page, the file's name nor the
 * command shows it. Null: no invitation was opened.
 */
export async function begin(inbox: Pick<AssistantInbox, 'decide'>): Promise<Invitation | null> {
  const { origin, protocol, hostname } = window.location;
  if (protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return null;
  const secret = text(crypto.getRandomValues(new Uint8Array(32)));
  const reply = await inbox.decide({ action: 'invite', claim: text(sha256(utf8ToBytes(secret))) });
  if (!reply.ok || !reply.invite) return null;
  const { id } = reply.invite;
  const file = 'intafaced-' + id.slice(0, 8) + '.mjs';
  return {
    id,
    file,
    save() {
      const link = document.createElement('a');
      const url = URL.createObjectURL(new Blob([connector(origin, id, secret)], { type: 'text/javascript' }));
      link.href = url;
      link.download = file;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    },
  };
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
export const paid: Connector['paid'] = (job, items) => {
  const draft = job.proposals.find((p) => p.tool === 'prepare_payment');
  if (!draft || draft.membership) return null;
  return (
    items.find(
      (i) =>
        i.id === job.id &&
        i.kind === 'payment' &&
        i.way === 'out' &&
        i.state === 'arrived' &&
        i.final &&
        (i.who?.was ?? i.who?.handle ?? i.once)?.toLowerCase() === draft.handle.toLowerCase() &&
        i.amount === draft.amount &&
        (i.note ?? '') === (draft.note ?? ''),
    ) ?? null
  );
};
export const shareReceipt: Connector['shareReceipt'] = async (inbox, id, itemId) => {
  if (id !== itemId) return false;
  const r = await inbox.decide({ action: 'share_receipt', id, itemId });
  return r.ok && r.job?.id === id && r.job.receipt?.id === itemId;
};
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

export { membership, membershipCheck } from '../../../base/assistant-membership.ts';
