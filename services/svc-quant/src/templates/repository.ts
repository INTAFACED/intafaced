import type { QuantSignalRules } from '@intafaced/contracts';

export interface TemplateVersion {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly description: string;
  readonly rules: QuantSignalRules;
  readonly releaseNote: string;
  readonly publishedAt: string;
}

export interface TemplatePublishInput {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly rules: QuantSignalRules;
  readonly releaseNote: string;
  readonly reason: string;
  readonly publishedBy: string;
  readonly idempotencyKey: string;
}

export interface TemplateListingInput {
  readonly id: string;
  readonly listed: boolean;
  readonly reason: string;
  readonly setBy: string;
  readonly idempotencyKey: string;
}

export interface TemplateListing {
  readonly id: string;
  readonly listed: boolean;
  readonly setAt: string;
}

export interface TemplatePage {
  readonly templates: readonly TemplateVersion[];
  readonly nextCursor: string | null;
}

export interface TemplateRepository {
  publish(input: TemplatePublishInput): Promise<TemplateVersion>;
  list(input: { limit: number; cursor?: string | null }): Promise<TemplatePage>;
  get(id: string): Promise<readonly TemplateVersion[] | null>;
  setListed(input: TemplateListingInput): Promise<TemplateListing>;
}

export function sameContent(
  a: Omit<TemplateVersion, 'version' | 'publishedAt'>,
  b: Omit<TemplatePublishInput, 'reason' | 'publishedBy' | 'idempotencyKey'>,
) {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.description === b.description &&
    a.releaseNote === b.releaseNote &&
    JSON.stringify(a.rules) === JSON.stringify(b.rules)
  );
}
