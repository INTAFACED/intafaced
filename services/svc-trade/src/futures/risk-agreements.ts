import type { Sql } from 'postgres';

export const AGREEMENT_KINDS = ['derivatives_risk', 'margin_terms'] as const;
export type AgreementKind = (typeof AGREEMENT_KINDS)[number];

export function isAgreementKind(value: unknown): value is AgreementKind {
  return typeof value === 'string' && (AGREEMENT_KINDS as readonly string[]).includes(value);
}

export function agreementTextId(kind: AgreementKind, version: number, region: string): string {
  return `${kind}:v${version}:${region}`;
}
