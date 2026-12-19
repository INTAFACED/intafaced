import type {
  AcademyCertDesign,
  AcademyCertDesigns,
  AcademyCertExports,
  AcademyIssuedCerts,
} from '@intafaced/contracts/academy-cert-designs';
import type { AcademyCertIssueRule } from '@intafaced/contracts/academy-certificates';
import type { Part } from '@/lib/part';

export type { AcademyCertDesign, AcademyCertIssueRule };

export type CertIssueRules = Readonly<Record<string, Part<AcademyCertIssueRule | null>>>;

export interface CertDesignsView {
  readonly designs: Part<AcademyCertDesigns>;
  readonly issueRules: CertIssueRules;
  readonly asOf: string;
}

export interface IssuedCertsView {
  readonly issued: Part<AcademyIssuedCerts>;
  readonly exports: Part<AcademyCertExports>;
  readonly certificate: string | null;
  readonly asOf: string;
}

export type CertDeskReply =
  | {
      readonly ok: true;
      readonly what: string;
      readonly warning: string | null;
    }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };
