export interface KillAuditLike {
  readonly at: string;
  readonly module: string;
  readonly actor: string;
  readonly confirmOperatorId?: string | null;
  readonly reason: string;
  readonly previous: boolean;
  readonly next: boolean;
}
