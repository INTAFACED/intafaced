export interface ShareLink {
  readonly runId: string;
  readonly accountId: string;
  readonly seq: number;
  readonly key: string;
  readonly tokenHash: string;
  readonly createdAt: string;
  readonly revokedAt: string | null;
}

export interface ShareCreateInput {
  readonly accountId: string;
  readonly runId: string;
  readonly seq: number;
  readonly now: string;
}

export interface ShareCreated {
  readonly link: ShareLink;
  readonly links: number;
  readonly token: string | null;
}

export interface ShareOpenInput {
  readonly token: string;
  readonly rate: number;
  readonly windowMs: number;
  readonly nowMs: number;
}

export type ShareOpened = { readonly kind: 'ok'; readonly link: ShareLink } | { readonly kind: 'missing' } | { readonly kind: 'limited' };

export interface ShareRepository {
  list(input: { readonly accountId: string; readonly runId: string }): Promise<readonly ShareLink[]>;
  create(input: ShareCreateInput): Promise<ShareCreated>;
  revoke(input: { readonly accountId: string; readonly runId: string; readonly now: string }): Promise<{ readonly links: number }>;
  matchActive(input: { readonly accountId: string; readonly runId: string; readonly token: string }): Promise<ShareLink | null>;
  openPublic(input: ShareOpenInput): Promise<ShareOpened>;
}

export function shareOpenKind(active: ShareLink | null, used: number, rate: number): ShareOpened {
  if (!active) return { kind: 'missing' };
  if (used >= rate) return { kind: 'limited' };
  return { kind: 'ok', link: active };
}

export function resultShareKey(runId: string, seq: number): string {
  return `result.share:${runId}:${seq}`;
}
