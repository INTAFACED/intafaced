import type { ProviderTermsEvent, ProviderTermsView } from '@intafaced/contracts/pay-provider-terms-procedures';
import type { ProviderTermsStore } from './store.js';
import { decideSave, normalizeTerms, termsOfView, type ProviderTermsChange } from './terms.js';

export class MemoryProviderTermsStore implements ProviderTermsStore {
  readonly rows = new Map<string, ProviderTermsView>();
  readonly events: ProviderTermsEvent[] = [];

  constructor(private readonly now: () => Date = () => new Date('2026-12-20T00:00:00.000Z')) {}

  async list(): Promise<ProviderTermsView[]> {
    return [...this.rows.values()].sort((a, b) => (a.providerId < b.providerId ? -1 : 1));
  }

  async get(providerId: string): Promise<ProviderTermsView | null> {
    return this.rows.get(providerId) ?? null;
  }

  async history(providerId: string | undefined, limit: number): Promise<ProviderTermsEvent[]> {
    return this.events
      .filter((e) => providerId === undefined || e.providerId === providerId)
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limit);
  }

  async save(change: ProviderTermsChange): Promise<ProviderTermsView> {
    const terms = normalizeTerms(change.terms);
    const before = this.rows.get(terms.providerId) ?? null;
    decideSave(before, change);
    const saved: ProviderTermsView = {
      ...terms,
      version: (before?.version ?? 0) + 1,
      updatedAt: this.now().toISOString(),
      updatedBy: change.actorId,
    };
    this.rows.set(terms.providerId, saved);
    this.events.push({
      seq: this.events.length + 1,
      providerId: terms.providerId,
      version: saved.version,
      actorId: change.actorId,
      before: before ? termsOfView(before) : null,
      after: terms,
      reason: change.reason,
      createdAt: saved.updatedAt,
    });
    return saved;
  }
}
