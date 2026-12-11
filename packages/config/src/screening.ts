import { hasLocalTestMarker } from './app-env.js';

/**
 * SANCTIONS / REGION SCREENING LIST — §24 Lane A, as configuration.
 *
 *   "Sanctions-screening on the hosted front-end per applicable law; the
 *    contracts themselves are permissionless infrastructure."
 *
 * WHY THIS FILE EXISTS
 *
 * `checkAccess` has always been able to refuse a region. Nothing has ever told
 * it which regions to refuse, so it refused none — and a decision that screened
 * nothing was byte-for-byte identical to a decision that screened a real list
 * and cleared you. Every call site, every test and every log line saw the same
 * `allowed`. The mechanism was green because it was empty.
 *
 * This file makes the states different things:
 *
 *   `unset`          → NO list was consulted. Not "clean", *unknown*.
 *   `listed`         → a list exists, and this region is not on it.
 *   `reviewed-empty` → somebody with standing reviewed it and recorded that no
 *                      region is screened out. A decision, not a default.
 *
 * and `assertScreeningConfigured` (jurisdiction.ts) refuses to let a
 * production-like process boot in the first state.
 *
 * THIS FILE IS ONE AUTHORITY. THE JURISDICTION MATRIX IS A DIFFERENT ONE.
 *
 * A `ScreeningList` is COUNSEL-SUPPLIED CONTENT: who may not be served, for
 * legal reasons, under a named governance record.
 *
 * A `JURISDICTION_MATRIX` entry is BUSINESS CONFIGURATION: which markets we have
 * decided to open, at what tier, with what limits — edited by ordinary
 * contributors in ordinary PRs, for licensing, commercial or product reasons.
 *
 * They used to share this type. `JURISDICTION_MATRIX` blocks were folded into a
 * `ScreeningList` and merged with the env list, so ONE commercially-blocked
 * region flipped the production boot guard from "refuse to start" to
 * "satisfied" while the sanctions list was still empty and nobody in counsel had
 * supplied anything. That is exactly what the pay spec forbids — "nobody can
 * loosen a sanctions check while tuning something else" — arriving through the
 * jurisdiction matrix instead of through fraud.
 *
 * So: nothing in this file may be constructed from the matrix. A matrix block is
 * a `BusinessBlock` (jurisdiction.ts), it still refuses the region, and it
 * cannot satisfy this authority's guard. Where the two cannot be told apart —
 * a `blocked: true` entry whose reason nobody wrote down — the ambiguous case
 * REFUSES in both directions: the region stays blocked, and the boot guard stays
 * unsatisfied.
 *
 * THE SANCTIONED LIST ROWS — the owner's launch default, UNSIGNED until he signs
 *
 * The owner decided the contents (project-state OWNER 258 (1)): "use
 * Hyperliquid's own restricted list as the launch default, signed by you, with
 * counsel reviewing at launch prep. Until a list exists, the live app lets
 * nobody in." `SANCTIONED_LIST_ROWS` below is that list as rows: one per
 * jurisdiction, with its ISO 3166 code, the reason, the source link, and a mark
 * that the row is the agents' reading of the sanctioned territories (Hyperliquid
 * terms 1.6 (b); citizens of the same rows, 1.6 (c)), not Hyperliquid's text.
 *
 * Each row carries a `signature` that is `null` until the owner signs. Which
 * list a process screens with (`envScreeningList`):
 *
 *   1. `INTAFACED_SANCTIONS_REGIONS` set (non-blank) → the env value, as below.
 *      The operator's override: an env list REPLACES the rows, and `none` keeps
 *      its attribution rule. On APP_ENV `dev` or `test` the unsigned rows are
 *      added to it (unless switched off, as in 3), so a TEST list on a test stack
 *      never serves a country the launch default blocks.
 *   2. Otherwise, rows all signed                   → the rows, everywhere.
 *   3. Otherwise, APP_ENV exactly `dev` or `test`    → the unsigned rows, so a
 *      test stack screens with real content (unless
 *      `INTAFACED_UNSIGNED_SANCTIONS_ROWS=off`, which keeps it `unset`).
 *   4. Otherwise                                     → `unset`, and the boot guard
 *      refuses: "the live app lets nobody in" until the owner signs.
 *
 * WHAT THIS FILE DELIBERATELY DOES NOT CONTAIN: a signed list. A production-like
 * process ships empty (`UNSET_SCREENING_LIST`) until the owner signs every row
 * or the operator supplies the env list, and an agent never writes a signature. These rows are screening content,
 * never business blocks: nothing here is built from `JURISDICTION_MATRIX`.
 *
 * THE CONFIGURED SHAPE — one variable, three answers
 *
 *   INTAFACED_SANCTIONS_REGIONS
 *     Unset or blank      → the rows (signed, or unsigned on dev/test), else
 *                           `unset`. Boot guard refuses on `unset`.
 *     `none`              → `reviewed-empty`. See below; requires attribution.
 *     A list of codes     → `listed`.
 *
 *     A list is comma-separated. Each item is an ISO 3166-1 alpha-2 country
 *     code or an ISO 3166-2 subdivision code (`AA-01`: a region listed without
 *     its country), optionally followed by `:` and the reason an operator (or a
 *     refused user) should see. A listed country covers its subdivisions; a
 *     listed subdivision covers only itself. Whitespace around items is ignored; codes are case-insensitive.
 *
 *       INTAFACED_SANCTIONS_REGIONS="AA:UNSC resolution ref,BB:programme ref"
 *
 *     A reason is not required, but supply one. It is what the refusal says,
 *     what the audit log carries, and what tells the next operator whether an
 *     entry is still current or a leftover from a lifted programme.
 *
 *     ONE VARIABLE, NOT TWO, on purpose: "reviewed and deliberately empty" is an
 *     answer to the same question a list answers, so it lives in the same place.
 *     A second variable would create a state where both are set and contradict
 *     each other, and there is no honest way to resolve that.
 *
 *   INTAFACED_SANCTIONS_LIST_SOURCE
 *     Free-text provenance for the answer above — the governance record, ticket,
 *     or published list revision it came from. Recorded on every screening
 *     decision so "who decided this, and when" is answerable from a log line
 *     rather than from someone's memory.
 *
 *       INTAFACED_SANCTIONS_LIST_SOURCE="counsel-memo-2026-08-01"
 *
 *     OPTIONAL for a list, MANDATORY for `none`. Not an inconsistency: a
 *     populated list is self-evidencing — someone typed region codes and reasons,
 *     and the content itself is the act. `none` has no content. Attribution is
 *     then the ONLY evidence that a review happened rather than somebody
 *     silencing a boot failure, so without it there is nothing to distinguish
 *     the two and the parser refuses.
 */

export const SANCTIONS_REGIONS_ENV = 'INTAFACED_SANCTIONS_REGIONS';

export const SANCTIONS_SOURCE_ENV = 'INTAFACED_SANCTIONS_LIST_SOURCE';

export const SCREENING_REVIEWED_EMPTY = 'none';

export type BlockAuthority =
  | 'screening'
  | 'business';

export type ScreeningDeclaration =
  | 'unset'
  | 'listed'
  | 'reviewed-empty';

export interface ScreenedRegion {
  readonly region: string;
  readonly reason: string;
  readonly source: string;
  readonly authority: 'screening';
}

export interface ScreeningList {
  readonly regions: readonly ScreenedRegion[];
  readonly declaration: ScreeningDeclaration;
  readonly configured: boolean;
  readonly source: string;
}

export const SHIPPED_SCREENING_REGIONS: readonly ScreenedRegion[] = [];

export interface SanctionedRowSignature {
  readonly signedBy: string;
  readonly signedAt: string;
  readonly record: string;
}

export const SANCTIONED_ROW_READING = "agents' reading, not Hyperliquid's text" as const;

export const OFAC_SANCTIONS_PROGRAMS_URL = 'https://ofac.treasury.gov/sanctions-programs-and-country-information';

export interface SanctionedRow {
  readonly region: string;
  readonly reason: string;
  readonly sourceUrl: string;
  readonly reading: typeof SANCTIONED_ROW_READING;
  readonly signature: SanctionedRowSignature | null;
}

function row(region: string, reason: string): SanctionedRow {
  return { region, reason, sourceUrl: OFAC_SANCTIONS_PROGRAMS_URL, reading: SANCTIONED_ROW_READING, signature: null };
}

export const SANCTIONED_LIST_ROWS: readonly SanctionedRow[] = [
  row('CU', 'Cuba: comprehensively sanctioned (OFAC Cuba sanctions)'),
  row('IR', 'Iran: comprehensively sanctioned (OFAC Iran sanctions)'),
  row('KP', 'North Korea: comprehensively sanctioned (OFAC North Korea sanctions)'),
  row('SY', 'Syria: comprehensively sanctioned (OFAC Syria sanctions)'),
  row('UA-43', 'Crimea region of Ukraine: comprehensively sanctioned (OFAC Ukraine-/Russia-related sanctions)'),
  row('UA-40', 'Sevastopol, Crimea region of Ukraine: comprehensively sanctioned (OFAC Ukraine-/Russia-related sanctions)'),
  row('UA-14', 'Donetsk region of Ukraine: comprehensively sanctioned (OFAC Ukraine-/Russia-related sanctions)'),
  row('UA-09', 'Luhansk region of Ukraine: comprehensively sanctioned (OFAC Ukraine-/Russia-related sanctions)'),
  row('UA-65', 'Kherson region of Ukraine: not served, as its occupied areas are under Ukraine-/Russia-related sanctions'),
  row('UA-23', 'Zaporizhzhia region of Ukraine: not served, as its occupied areas are under Ukraine-/Russia-related sanctions'),
];

export const SANCTIONED_ROWS_SOURCE_SIGNED = 'config:SANCTIONED_LIST_ROWS (signed)';
export const SANCTIONED_ROWS_SOURCE_UNSIGNED = `config:SANCTIONED_LIST_ROWS (unsigned, ${SANCTIONED_ROW_READING}; dev/test only)`;

function signatureComplete(sig: SanctionedRowSignature | null): boolean {
  return sig !== null && sig.signedBy.trim() !== '' && sig.signedAt.trim() !== '' && sig.record.trim() !== '';
}

export function sanctionedRowsSigned(rows: readonly SanctionedRow[] = SANCTIONED_LIST_ROWS): boolean {
  return rows.length > 0 && rows.every((r) => signatureComplete(r.signature));
}

export function screeningListFromRows(rows: readonly SanctionedRow[] = SANCTIONED_LIST_ROWS): ScreeningList {
  if (rows.length === 0) return UNSET_SCREENING_LIST;
  const source = sanctionedRowsSigned(rows) ? SANCTIONED_ROWS_SOURCE_SIGNED : SANCTIONED_ROWS_SOURCE_UNSIGNED;
  const seen = new Set<string>();
  const regions = rows.map((r): ScreenedRegion => {
    const region = r.region.trim().toUpperCase();
    if (!REGION_CODE.test(region) || seen.has(region)) {
      throw new ScreeningListError('Invalid SANCTIONED_LIST_ROWS:', [`row ${region} is not a unique ISO 3166 code`]);
    }
    seen.add(region);
    return { region, reason: r.reason, source, authority: 'screening' };
  });
  return { regions, declaration: 'listed', configured: true, source };
}

export const UNSET_SCREENING_LIST: ScreeningList = {
  regions: SHIPPED_SCREENING_REGIONS,
  declaration: 'unset',
  configured: false,
  source: 'unconfigured',
};

export const OWNER_LIST_REQUIRED_ENVS = ['staging', 'prod'] as const;

export const SCREENING_FIXTURE_MARKERS = ['placeholder', 'test-fixture', 'not-a-real-list'] as const;

export const SCREENING_REFUSE_UNCONFIGURED = 'denied.screening_unconfigured' as const;

export const SCREENING_REFUSE_FIXTURE = 'denied.screening_fixture' as const;

export type ScreeningMoneyRefuseCode = typeof SCREENING_REFUSE_UNCONFIGURED | typeof SCREENING_REFUSE_FIXTURE;

export type ScreeningMoneyGrade = 'unconfigured' | 'fixture' | 'counsel';

export function screeningLooksLikeFixture(...texts: readonly string[]): boolean {
  return texts.some((text) => {
    if (hasLocalTestMarker(text)) return true;
    const lower = text.toLowerCase();
    return SCREENING_FIXTURE_MARKERS.some((marker) => lower.includes(marker));
  });
}

export function screeningMoneyGrade(list: ScreeningList): ScreeningMoneyGrade {
  if (list.declaration === 'unset') return 'unconfigured';
  if (screeningLooksLikeFixture(list.source, ...list.regions.flatMap((r) => [r.source, r.reason]))) return 'fixture';
  return 'counsel';
}

export type ScreeningMoneyPosture =
  | {
      readonly allowed: true;
      readonly code: 'allowed.screening_counsel' | 'allowed.screening_dev_gap';
      readonly grade: ScreeningMoneyGrade;
      readonly readsAsScreenedClean: boolean;
    }
  | {
      readonly allowed: false;
      readonly code: ScreeningMoneyRefuseCode;
      readonly grade: ScreeningMoneyGrade;
      readonly readsAsScreenedClean: false;
    };

export function evaluateScreeningMoneyPosture(list: ScreeningList, appEnv: string): ScreeningMoneyPosture {
  const grade = screeningMoneyGrade(list);
  const enforced = (OWNER_LIST_REQUIRED_ENVS as readonly string[]).includes(appEnv);
  if (grade === 'counsel') {
    return { allowed: true, code: 'allowed.screening_counsel', grade, readsAsScreenedClean: true };
  }
  if (enforced && grade === 'unconfigured') {
    return { allowed: false, code: SCREENING_REFUSE_UNCONFIGURED, grade, readsAsScreenedClean: false };
  }
  if (enforced && grade === 'fixture') {
    return { allowed: false, code: SCREENING_REFUSE_FIXTURE, grade, readsAsScreenedClean: false };
  }
  return { allowed: true, code: 'allowed.screening_dev_gap', grade, readsAsScreenedClean: false };
}

export class ScreeningMoneyPostureError extends Error {
  constructor(
    readonly appEnv: string,
    readonly code: ScreeningMoneyRefuseCode,
    readonly grade: ScreeningMoneyGrade,
  ) {
    const named = `APP_ENV=${appEnv}`;
    super(
      code === SCREENING_REFUSE_UNCONFIGURED
        ? `SANCTIONS SCREENING MONEY POSTURE REFUSED (${named}, ${code}). ` +
            `Empty or whitespace ${SANCTIONS_REGIONS_ENV} is unset — not clean. ` +
            `Counsel/Nitro must supply a list (or attributed "${SCREENING_REVIEWED_EMPTY}"). ` +
            `Agents must not invent country codes.`
        : `SANCTIONS SCREENING MONEY POSTURE REFUSED (${named}, ${code}). ` +
            `A placeholder/test list cannot be read as screened clean. ` +
            `Replace fixture provenance/reasons with a counsel governance record. ` +
            `Agents must not invent country codes.`,
    );
    this.name = 'ScreeningMoneyPostureError';
  }
}

export function ownerListSatisfiesBoot(list: ScreeningList): boolean {
  return list.declaration !== 'unset';
}

export function ownerListSatisfiesMoneyPosture(list: ScreeningList): boolean {
  return screeningMoneyGrade(list) === 'counsel';
}

export type ScreeningConsult =
  | { readonly outcome: 'unconsulted'; readonly region: string; readonly declaration: 'unset' }
  | {
      readonly outcome: 'hit';
      readonly region: string;
      readonly reason: string;
      readonly source: string;
      readonly declaration: 'listed';
    }
  | {
      readonly outcome: 'fixture';
      readonly region: string;
      readonly declaration: 'listed' | 'reviewed-empty';
      readonly source: string;
    }
  | {
      readonly outcome: 'clear';
      readonly region: string;
      readonly declaration: 'listed' | 'reviewed-empty';
      readonly source: string;
    };

export function consultScreeningList(list: ScreeningList, region: string): ScreeningConsult {
  const code = region.trim().toUpperCase();
  if (list.declaration === 'unset') {
    return { outcome: 'unconsulted', region: code, declaration: 'unset' };
  }
  const grade = screeningMoneyGrade(list);
  if (list.declaration === 'reviewed-empty') {
    if (grade === 'fixture') {
      return { outcome: 'fixture', region: code, declaration: 'reviewed-empty', source: list.source };
    }
    return { outcome: 'clear', region: code, declaration: 'reviewed-empty', source: list.source };
  }
  const chain = regionCodeChain(code);
  const hit = list.regions.find((entry) => chain.includes(entry.region));
  if (hit) {
    return { outcome: 'hit', region: code, reason: hit.reason, source: hit.source, declaration: 'listed' };
  }
  if (grade === 'fixture') {
    return { outcome: 'fixture', region: code, declaration: 'listed', source: list.source };
  }
  return { outcome: 'clear', region: code, declaration: 'listed', source: list.source };
}

export class ScreeningListError extends Error {
  constructor(
    message: string,
    readonly issues: readonly string[],
  ) {
    super(`${message}\n  - ${issues.join('\n  - ')}`);
    this.name = 'ScreeningListError';
  }
}

const REGION_CODE = /^[A-Za-z]{2}(?:-[A-Za-z0-9]{1,3})?$/;
const SUBDIVISION_CODE = /^([A-Z]{2})-[A-Z0-9]{1,3}$/;

export function isSubdivisionCode(code: string): boolean {
  return SUBDIVISION_CODE.test(code.trim().toUpperCase());
}

export function regionCodeChain(region: string): readonly string[] {
  const code = region.trim().toUpperCase();
  const m = SUBDIVISION_CODE.exec(code);
  return m ? [code, m[1]!] : [code];
}

export function parseScreeningList(raw: string | undefined, source?: string): ScreeningList {
  const trimmed = raw?.trim() ?? '';
  if (trimmed === '') return UNSET_SCREENING_LIST;

  const attribution = source?.trim() ?? '';

  if (trimmed.toLowerCase() === SCREENING_REVIEWED_EMPTY) {
    if (attribution === '') {
      throw new ScreeningListError(`${SANCTIONS_REGIONS_ENV}="${trimmed}" needs an attributable source:`, [
        `"${SCREENING_REVIEWED_EMPTY}" is the statement "this was reviewed, and no region is screened out". ` +
          `That is a compliance decision with an owner, not a default.`,
        `Set ${SANCTIONS_SOURCE_ENV} to the governance record that says so ` + `(e.g. ${SANCTIONS_SOURCE_ENV}="counsel-memo-2026-08-01").`,
        `If nobody has reviewed this yet, leave ${SANCTIONS_REGIONS_ENV} unset instead. ` +
          `An unset variable is the honest answer, and the boot guard will say so out loud.`,
      ]);
    }
    return { regions: [], declaration: 'reviewed-empty', configured: true, source: attribution };
  }

  const provenance = attribution || `env:${SANCTIONS_REGIONS_ENV}`;
  const issues: string[] = [];
  const seen = new Set<string>();
  const regions: ScreenedRegion[] = [];

  let position = 0;
  for (const item of trimmed.split(',')) {
    const entry = item.trim();
    position += 1;
    if (entry === '') continue;

    const colon = entry.indexOf(':');
    const code = (colon === -1 ? entry : entry.slice(0, colon)).trim();
    const reason = (colon === -1 ? '' : entry.slice(colon + 1)).trim();

    if (!REGION_CODE.test(code)) {
      issues.push(
        `entry ${position} — expected an ISO 3166-1 alpha-2 or ISO 3166-2 code, optionally followed by ":reason" (value not shown)`,
      );
      continue;
    }

    const upper = code.toUpperCase();
    if (seen.has(upper)) {
      issues.push(`entry ${position} repeats an earlier region — one entry per region, so there is one reason to maintain`);
      continue;
    }

    seen.add(upper);
    regions.push({
      region: upper,
      reason: reason || `Not served in ${upper} (sanctions screening, §24 Lane A)`,
      source: provenance,
      authority: 'screening',
    });
  }

  if (issues.length > 0) {
    throw new ScreeningListError(`Invalid ${SANCTIONS_REGIONS_ENV}:`, issues);
  }

  if (regions.length === 0) return UNSET_SCREENING_LIST;

  return { regions, declaration: 'listed', configured: true, source: provenance };
}

export function configuredScreeningList(
  env: Record<string, string | undefined> = process.env,
  rows: readonly SanctionedRow[] = SANCTIONED_LIST_ROWS,
): ScreeningList {
  const raw = env[SANCTIONS_REGIONS_ENV];
  const appEnv = env.APP_ENV;
  const unsignedRowsApply = (appEnv === 'dev' || appEnv === 'test') && !unsignedRowsSwitchedOff(env);
  if ((raw?.trim() ?? '') !== '') {
    const list = parseScreeningList(raw, env[SANCTIONS_SOURCE_ENV]);
    return unsignedRowsApply && !sanctionedRowsSigned(rows) ? withRows(list, rows) : list;
  }
  if (sanctionedRowsSigned(rows)) return screeningListFromRows(rows);
  if (unsignedRowsApply) return screeningListFromRows(rows);
  return UNSET_SCREENING_LIST;
}

function withRows(list: ScreeningList, rows: readonly SanctionedRow[]): ScreeningList {
  const named = new Set(list.regions.map((r) => r.region));
  const added = screeningListFromRows(rows).regions.filter((r) => !named.has(r.region));
  if (added.length === 0) return list;
  return { ...list, regions: [...list.regions, ...added], declaration: 'listed', configured: true };
}

export const UNSIGNED_SANCTIONS_ROWS_ENV = 'INTAFACED_UNSIGNED_SANCTIONS_ROWS';

function unsignedRowsSwitchedOff(env: Record<string, string | undefined>): boolean {
  return env[UNSIGNED_SANCTIONS_ROWS_ENV]?.trim().toLowerCase() === 'off';
}

let cache: {
  raw: string | undefined;
  source: string | undefined;
  appEnv: string | undefined;
  rowsOff: string | undefined;
  list: ScreeningList;
} | null = null;

export function envScreeningList(env: Record<string, string | undefined> = process.env): ScreeningList {
  const raw = env[SANCTIONS_REGIONS_ENV];
  const source = env[SANCTIONS_SOURCE_ENV];
  const appEnv = env.APP_ENV;
  const rowsOff = env[UNSIGNED_SANCTIONS_ROWS_ENV];
  if (cache && cache.raw === raw && cache.source === source && cache.appEnv === appEnv && cache.rowsOff === rowsOff) return cache.list;
  const list = configuredScreeningList(env);
  cache = { raw, source, appEnv, rowsOff, list };
  return list;
}
