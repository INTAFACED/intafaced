// screening-content-ok: ships empty. List content comes from counsel and the owner (§24 Lane A, Class X); this file is the mechanism only.
import { hasLocalTestMarker } from './app-env.js';

export const SANCTIONS_REGIONS_ENV = 'INTAFACED_SANCTIONS_REGIONS';

export const SANCTIONS_SOURCE_ENV = 'INTAFACED_SANCTIONS_LIST_SOURCE';

export const SCREENING_REVIEWED_EMPTY = 'none';

export type BlockAuthority = 'screening' | 'business';

export type ScreeningDeclaration = 'unset' | 'listed' | 'reviewed-empty';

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

export const SHIPPED_SCREENING_REGIONS: readonly ScreenedRegion[] = Object.freeze([]);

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

export const UNSET_SCREENING_LIST: ScreeningList = Object.freeze({
  regions: SHIPPED_SCREENING_REGIONS,
  declaration: 'unset',
  configured: false,
  source: 'unconfigured',
});

export const OWNER_LIST_REQUIRED_ENVS = ['staging', 'prod'] as const;

export const SCREENING_FIXTURE_MARKERS = ['placeholder', 'test-fixture', 'not-a-real-list'] as const;

export const SCREENING_REFUSE_UNCONFIGURED = 'denied.screening_unconfigured' as const;

export const SCREENING_REFUSE_FIXTURE = 'denied.screening_fixture' as const;

export type ScreeningMoneyRefuseCode = typeof SCREENING_REFUSE_UNCONFIGURED | typeof SCREENING_REFUSE_FIXTURE;

export type ScreeningMoneyGrade = 'unconfigured' | 'fixture' | 'counsel';

const screeningGradeCache = new WeakMap<ScreeningList, ScreeningMoneyGrade>();

export function isFrozenScreeningList(list: ScreeningList): boolean {
  if (!Object.isFrozen(list) || !Object.isFrozen(list.regions)) return false;
  for (const region of list.regions) {
    if (!Object.isFrozen(region)) return false;
  }
  return true;
}

function freezeScreeningList(list: ScreeningList): ScreeningList {
  for (const region of list.regions) {
    Object.freeze(region);
  }
  Object.freeze(list.regions);
  return Object.freeze(list);
}

function textLooksLikeFixture(text: string): boolean {
  if (hasLocalTestMarker(text)) return true;
  const lower = text.toLowerCase();
  return SCREENING_FIXTURE_MARKERS.some((marker) => lower.includes(marker));
}

export function screeningLooksLikeFixture(...texts: readonly string[]): boolean {
  return texts.some(textLooksLikeFixture);
}

export function screeningMoneyGrade(list: ScreeningList): ScreeningMoneyGrade {
  const cached = screeningGradeCache.get(list);
  if (cached !== undefined) return cached;
  let grade: ScreeningMoneyGrade;
  if (list.declaration === 'unset') {
    grade = 'unconfigured';
  } else if (textLooksLikeFixture(list.source)) {
    grade = 'fixture';
  } else {
    grade = 'counsel';
    for (const region of list.regions) {
      if (textLooksLikeFixture(region.source) || textLooksLikeFixture(region.reason)) {
        grade = 'fixture';
        break;
      }
    }
  }
  if (isFrozenScreeningList(list)) {
    screeningGradeCache.set(list, grade);
  }
  return grade;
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
            `Counsel or the owner must supply a list (or attributed "${SCREENING_REVIEWED_EMPTY}"). ` +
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
  const list = freezeScreeningList(configuredScreeningList(env));
  cache = { raw, source, appEnv, rowsOff, list };
  return list;
}
