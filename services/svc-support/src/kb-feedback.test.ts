import { describe, expect, it } from 'vitest';
import { isPersonalText, QUESTION_WORDS } from '@intafaced/contracts/personal-text';
import { BIP39_ENGLISH } from '@intafaced/contracts/bip39-english';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { SUPPORT_COMMENT_SECRET_REFUSED } from './comment-secrets.js';

const USER = '11111111-1111-4111-8111-111111111111';

function clocked(kb: { feedbackRateLimit?: number | null; feedbackRateWindowSeconds?: number | null; searchQueryMax?: number | null }) {
  let now = new Date('2026-10-23T00:00:00.000Z');
  const store = new MemorySupportStore();
  const support = new SupportService(
    store,
    undefined,
    undefined,
    undefined,
    null,
    () => now,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    kb,
  );
  return {
    support,
    store,
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
  };
}

async function publish(support: SupportService, id: string, tags?: string[]) {
  await support.publishKb({
    id,
    titleKey: `support.kb.${id}.title`,
    bodyKey: `support.kb.${id}.body`,
    baseRevision: 0,
    ...(tags ? { tags } : {}),
  });
}

describe('article feedback and search logs (SP-kb-03)', () => {
  it('refuses a comment holding a card number or a recovery phrase, and stores no vote and no request (#10355)', async () => {
    const { support, store } = clocked({ feedbackRateLimit: 10, feedbackRateWindowSeconds: 3600 });
    await publish(support, 'kb-fb-secret');
    const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    for (const [i, comment] of ['My card 4111 1111 1111 1111 did not work', `my phrase: ${phrase}`].entries()) {
      for (const openRequest of [true, false]) {
        await expect(
          support.kbFeedback({
            userId: USER,
            id: 'kb-fb-secret',
            helpful: false,
            comment,
            openRequest,
            clientRequestId: `fb-secret-${i}-${openRequest}`,
          }),
        ).rejects.toMatchObject({ code: SUPPORT_COMMENT_SECRET_REFUSED });
      }
    }
    expect(await support.listMyTickets({ userId: USER, limit: 10 })).toEqual([]);
    expect(store).toMatchObject({ feedback: new Map() });
  });

  // Catches: one person, or a script without an account, pushing an article to the top by opening it over and over.
  it('counts one person once a day for an article, and a visitor nobody knows not at all', async () => {
    const { support, store, advance } = clocked({});
    await publish(support, 'kb-a');
    await publish(support, 'kb-b');
    let press = 0;
    const open = (userId: string | null, articleId = 'kb-a') =>
      support.kbSearchClick({ articleId, query: `how ${press}`, clientRequestId: `click-${(press += 1)}`, userId });
    expect(await open(null)).toEqual({ recorded: false });
    for (let i = 0; i < 3; i += 1) expect(await open(USER)).toEqual({ recorded: true });
    await open(USER, 'kb-b');
    await open('22222222-2222-4222-8222-222222222222');
    advance(24 * 60 * 60 * 1000);
    await open(USER);
    expect(await store.listKbUse()).toEqual([
      { articleId: 'kb-a', uses: 3 },
      { articleId: 'kb-b', uses: 1 },
    ]);
    expect(JSON.stringify([...(store as unknown as { searchClicks: Map<string, unknown> }).searchClicks])).not.toContain(USER);
  });

  it('keeps a search nobody answered, and never one that names or opens an account', async () => {
    const { support, store } = clocked({});
    const phrase = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    for (const q of [`0x${'1a'.repeat(20)}`, 'ab'.repeat(32), phrase, 'someone@example.com'])
      expect(await support.searchKb(q, { limit: 10 })).toEqual([]);
    await support.searchKb('zebra crossing', { limit: 10 });
    expect(store).toMatchObject({ searchMisses: [{ query: 'zebra crossing' }] });
  });

  // Catches: a recovery phrase taken for a question because one of its words is thought to be a question's.
  it('takes no word of a recovery phrase for a question', () => {
    expect(BIP39_ENGLISH.filter((word) => QUESTION_WORDS.has(word))).toEqual([]);
    for (let at = 0; at + 12 <= BIP39_ENGLISH.length; at += 12)
      expect(isPersonalText(BIP39_ENGLISH.slice(at, at + 12).join(' '))).toBe(true);
  });
});
