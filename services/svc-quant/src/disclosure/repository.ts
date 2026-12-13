export interface DisclosureVersion {
  readonly version: number;
  readonly text: string;
  readonly publishedAt: string;
}

export interface DisclosureAcceptance {
  readonly accountId: string;
  readonly strategyId: string;
  readonly strategyVersion: number;
  readonly disclosureVersion: number;
  readonly acceptedAt: string;
  readonly key: string;
}

export interface DisclosureAcceptInput {
  readonly accountId: string;
  readonly strategyId: string;
  readonly strategyVersion: number;
  readonly disclosureVersion: number;
  readonly key: string;
}

export interface DisclosurePublishInput {
  readonly text: string;
  readonly reason: string;
  readonly publishedBy: string;
  readonly idempotencyKey: string;
}

export interface DisclosureCounts {
  readonly versions: readonly { readonly version: number; readonly publishedAt: string; readonly acceptances: number }[];
}

export interface DisclosureRepository {
  current(): Promise<DisclosureVersion | null>;
  publish(input: DisclosurePublishInput): Promise<DisclosureVersion>;
  accept(input: DisclosureAcceptInput): Promise<DisclosureAcceptance>;
  acceptance(input: Omit<DisclosureAcceptInput, 'key'>): Promise<DisclosureAcceptance | null>;
  counts(): Promise<DisclosureCounts>;
}
