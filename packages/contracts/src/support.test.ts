import { describe, expect, it } from 'vitest';
import {
  publicKbArticleOrNull,
  kbAudienceVisibleTo,
  setKbAudienceInputSchema,
  publishedKbArticles,
  createTicketInputSchema,
  SUPPORT_MESSAGE_HEADERS_MAX,
  supportTicketPropertiesSchema,
  supportTicketCategorySchema,
  supportTicketSchema,
  supportKbArticleSchema,
  type SupportContract,
  type SupportKbArticle,
} from './support.js';
import { supportHelpCentreSetInputSchema } from './support-help-centre.js';

const LIVE: SupportKbArticle = {
  id: 'kb-account-access',
  titleKey: 'support.kb.account_access.title',
  bodyKey: 'support.kb.account_access.body',
  revision: 1,
  published: true,
};

const DRAFT: SupportKbArticle = {
  id: 'kb-draft-only',
  titleKey: 'support.kb.draft_only.title',
  bodyKey: 'support.kb.draft_only.body',
  revision: 2,
  published: false,
};

const SPINE: SupportKbArticle = {
  id: 'kb-security-basics',
  titleKey: 'support.kb.security_basics.title',
  bodyKey: 'support.kb.security_basics.body',
};

function publicKbDoors(catalog: readonly SupportKbArticle[]): Pick<SupportContract, 'listKb' | 'searchKb' | 'getKbArticle'> {
  return {
    async listKb() {
      return publishedKbArticles(catalog);
    },
    async searchKb(query: string) {
      const rows = publishedKbArticles(catalog);
      const q = query.trim().toLowerCase();
      if (!q) return rows;
      return rows.filter(
        (a) => a.id.toLowerCase().includes(q) || a.titleKey.toLowerCase().includes(q) || a.bodyKey.toLowerCase().includes(q),
      );
    },
    async getKbArticle(id: string) {
      return publicKbArticleOrNull(catalog.find((a) => a.id === id) ?? null);
    },
  };
}

describe('supportKbArticleSchema — revision and published', () => {
  it('refuses non-boolean published', () => {
    expect(supportKbArticleSchema.safeParse({ ...SPINE, published: 'yes' }).success).toBe(false);
  });
});

describe('SupportContract searchKb / getKbArticle — public doors', () => {
  const desk = publicKbDoors([LIVE, DRAFT, SPINE]);

  it('searchKb omits unpublished; empty query is the published list', async () => {
    const all = await desk.searchKb('');
    expect(all.map((a) => a.id)).toEqual(['kb-account-access', 'kb-security-basics']);
    const hits = await desk.searchKb('account');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.id).toBe('kb-account-access');
    expect(await desk.searchKb('draft')).toEqual([]);
  });

  it('getKbArticle returns null for unknown and unpublished — it does not throw', async () => {
    await expect(desk.getKbArticle('kb-account-access')).resolves.toEqual(LIVE);
    await expect(desk.getKbArticle('kb-draft-only')).resolves.toBeNull();
    await expect(desk.getKbArticle('kb-does-not-exist')).resolves.toBeNull();
  });
});

describe('phishing report contract (I-signin-sessions-27)', () => {
  it('accepts phishing as a category and still accepts the four older ones', () => {
    // `scam` is a category since J-bank-18 #3 (BK-safe-02); an unknown category still refuses.
    for (const category of ['account', 'trading', 'deposit_withdraw', 'other', 'phishing', 'scam']) {
      expect(supportTicketCategorySchema.safeParse(category).success, category).toBe(true);
    }
    expect(supportTicketCategorySchema.safeParse('not_a_category').success).toBe(false);
  });

  it('create takes pasted headers and a client key, and older bodies still parse', () => {
    const base = { category: 'phishing', subject: 'Fake sign-in email', body: 'Forwarded below' } as const;
    expect(createTicketInputSchema.safeParse(base).success).toBe(true);
    expect(createTicketInputSchema.safeParse({ ...base, messageHeaders: 'Received: from mx', clientRequestId: 'k1' }).success).toBe(true);
  });

  it('refuses headers over the cap and an empty client key', () => {
    const base = { category: 'phishing', subject: 's', body: 'b' } as const;
    expect(createTicketInputSchema.safeParse({ ...base, messageHeaders: 'x'.repeat(SUPPORT_MESSAGE_HEADERS_MAX + 1) }).success).toBe(false);
    expect(createTicketInputSchema.safeParse({ ...base, messageHeaders: 'x'.repeat(SUPPORT_MESSAGE_HEADERS_MAX) }).success).toBe(true);
    expect(createTicketInputSchema.safeParse({ ...base, clientRequestId: '' }).success).toBe(false);
  });
});

describe('ticket properties contract (SP-tickets-04)', () => {
  const ticketId = '11111111-1111-4111-8111-111111111111';

  it('stored properties are null until set, and the owner-read ticket schema carries none of them', () => {
    expect(
      supportTicketPropertiesSchema.safeParse({ ticketId, priority: null, ticketType: null, labels: [], updatedAt: null }).success,
    ).toBe(true);
    const shape = Object.keys((supportTicketSchema as { shape: Record<string, unknown> }).shape);
    for (const key of ['priority', 'ticketType', 'labels']) expect(shape).not.toContain(key);
  });
});

describe('ticket lifecycle (SP-tickets-04)', () => {
  it('the owner-read ticket schema carries no desk lifecycle fact', () => {
    const shape = Object.keys((supportTicketSchema as { shape: Record<string, unknown> }).shape);
    for (const key of ['waitingOn', 'waitingSince', 'firstPublicReplyAt']) expect(shape).not.toContain(key);
  });
});

describe('help article audiences (SP-help-centre-02)', () => {
  const visitor = { signedIn: false, staff: false };
  const customer = { signedIn: true, staff: false };
  const desk = { signedIn: true, staff: true };

  it('shows each audience to exactly the readers it names', () => {
    expect(kbAudienceVisibleTo('public', visitor)).toBe(true);
    expect(kbAudienceVisibleTo(undefined, visitor)).toBe(true);
    expect(kbAudienceVisibleTo('signed_in', visitor)).toBe(false);
    expect(kbAudienceVisibleTo('signed_in', customer)).toBe(true);
    expect(kbAudienceVisibleTo('staff', visitor)).toBe(false);
    expect(kbAudienceVisibleTo('staff', customer)).toBe(false);
    expect(kbAudienceVisibleTo('staff', desk)).toBe(true);
  });

  it('setKbAudience needs a positive base revision and a known audience', () => {
    expect(setKbAudienceInputSchema.safeParse({ id: 'a', baseRevision: 1, audience: 'signed_in' }).success).toBe(true);
    expect(setKbAudienceInputSchema.safeParse({ id: 'a', baseRevision: 0, audience: 'signed_in' }).success).toBe(false);
    expect(setKbAudienceInputSchema.safeParse({ id: 'a', baseRevision: 1, audience: 'all' }).success).toBe(false);
  });
});

describe('help centre theme and change log (SP-help-centre-03)', () => {
  it('a theme alone is a change, and null clears it', () => {
    expect(supportHelpCentreSetInputSchema.safeParse({ theme: 'light', expectedRevision: 0, reason: 'r' }).success).toBe(true);
    expect(supportHelpCentreSetInputSchema.safeParse({ theme: null, expectedRevision: 0, reason: 'r' }).success).toBe(true);
    expect(supportHelpCentreSetInputSchema.safeParse({ theme: 'neon', expectedRevision: 0, reason: 'r' }).success).toBe(false);
  });
});
