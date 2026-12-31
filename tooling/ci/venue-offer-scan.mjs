#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OFFER_GATES = {
  schedule_cancel: { field: 'scheduledCancel' },
  place_orders: { field: 'ordersPerAction' },
  move_trigger: { field: 'movesTriggersInPlace' },
  set_position_mode: { field: 'positionModes' },
  move_position: { field: 'positionMoves' },
  update_isolated_margin: { read: 'isolatedMargin' },
  create_sub_account: { read: 'subAccounts' },
  sub_account_transfer: { read: 'subAccounts' },
  market_margin_transfer: { read: 'marketMargin' },
  set_account_mode: { read: 'accountMode' },
  vault_transfer: { read: 'vaults' },
  staking_transfer: { read: 'staking' },
  staking_delegate: { read: 'staking' },
  borrow: { read: 'loan' },
  repay: { read: 'loan' },
};

/** A screen that may send a refused kind while its issue is being built: `{ file, kind, issue }`. */
export const IN_FLIGHT = [];
export const IN_FLIGHT_ISSUES = [13102, 13103, 13104, 13105];

const SCREEN_ROOT = 'apps/customer/src';
const NOT_SCREEN = /\.(test|spec|testkit|fixtures|mock|stories)\.[cm]?[jt]sx?$|\/(harness|__tests__)\//;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function codeOf(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

export function notOfferedOf(text) {
  const start = text.search(/export const NOT_OFFERED\b/);
  if (start < 0) return null;
  const open = text.indexOf('{', text.indexOf('=', start));
  const close = text.indexOf('\n};', open);
  const body = codeOf(text.slice(open + 1, close < 0 ? undefined : close));
  const kinds = {};
  for (const m of body.matchAll(/^\s*([a-z_]+)\s*:\s*(['"`])((?:\\.|(?!\2).)*)\2/gms)) kinds[m[1]] = m[3];
  return kinds;
}

const declaresField = (code, field) => new RegExp(`(?<![\\w.])${esc(field)}\\??\\s*:`).test(code);
const definesRead = (code, read) =>
  new RegExp(`^\\s*(?:public\\s+|async\\s+)*${esc(read)}\\s*\\(|(?<![\\w.])${esc(read)}\\s*:\\s*(?:async\\s*)?(?:\\(|function)`, 'm').test(
    code,
  );

export function sentKinds(code, kinds) {
  const sent = new Set();
  for (const m of code.matchAll(/\bkind\s*:\s*(['"])([a-z_]+)\1(?!\s*;)/g)) if (kinds.has(m[2])) sent.add(m[2]);
  for (const kind of kinds) {
    const by = OFFER_GATES[kind]?.sentBy;
    if (by && new RegExp(`\\.${esc(by)}\\s*\\(`).test(code)) sent.add(kind);
  }
  return sent;
}

function propsFrom(screens, field) {
  const props = new Set();
  const re = new RegExp(`\\b([A-Za-z_]\\w*)=\\{[^\\n]*\\b${esc(field)}\\b`, 'g');
  for (const s of screens) for (const m of s.code.matchAll(re)) props.add(m[1]);
  return props;
}

function checkedBy(code, gate, screens) {
  if (gate.field) {
    if (new RegExp(`\\b${esc(gate.field)}\\b`).test(code)) return `reads ${gate.field}`;
    for (const prop of propsFrom(screens, gate.field))
      if (new RegExp(`\\b${esc(prop)}\\??\\s*:`).test(code)) return `takes ${prop}, set from ${gate.field}`;
    return null;
  }
  return new RegExp(`\\.${esc(gate.read)}\\s*\\(`).test(code) ? `reads the venue's ${gate.read}` : null;
}

export function scanOffers({ adapters, screens, inFlight = IN_FLIGHT, inFlightIssues = IN_FLIGHT_ISSUES }) {
  const failures = [];
  const notes = [];
  const checked = [];
  const refused = new Set(adapters.flatMap((a) => Object.keys(a.notOffered)));

  for (const kind of refused) {
    if (!Object.hasOwn(OFFER_GATES, kind)) {
      const by = adapters.filter((a) => Object.hasOwn(a.notOffered, kind)).map((a) => a.name);
      failures.push(
        `${by.join(', ')} refuses the intent kind ${kind}, and OFFER_GATES in tooling/ci/venue-offer-scan.mjs names no gate for it. ` +
          'Fix: name the venue descriptor field (or the venue read) a screen checks before it offers that control.',
      );
    }
  }
  for (const line of inFlight) {
    if (!inFlightIssues.includes(line.issue))
      failures.push(`IN_FLIGHT lets ${line.file} send ${line.kind} for #${line.issue}, which is not an issue being built now.`);
    else if (!refused.has(line.kind))
      notes.push(`IN_FLIGHT: ${line.kind} is built now (#${line.issue}): remove its line for ${line.file}.`);
  }

  for (const screen of screens) {
    for (const kind of sentKinds(screen.code, refused)) {
      const gate = OFFER_GATES[kind];
      if (!gate) continue;
      for (const adapter of adapters) {
        if (!Object.hasOwn(adapter.notOffered, kind)) continue;
        const how = checkedBy(screen.code, gate, screens);
        const broken = gate.field
          ? declaresField(adapter.code, gate.field) && `${adapter.name} declares ${gate.field} while it refuses ${kind}`
          : definesRead(adapter.code, gate.read) && `${adapter.name} answers the ${gate.read} read, so it doesn't stop the control`;
        if (how && !broken) {
          checked.push(`${screen.file}: ${kind} (${how})`);
          continue;
        }
        const held = inFlight.find((l) => l.file === screen.file && l.kind === kind && inFlightIssues.includes(l.issue));
        if (held) {
          notes.push(`${screen.file}: ${kind} waits on #${held.issue} (IN_FLIGHT).`);
          continue;
        }
        const gateWords = gate.field ? `the venue descriptor's ${gate.field}` : `the venue's ${gate.read} read`;
        const fixWords = how ? `a venue descriptor field that says whether it offers ${kind}` : gateWords;
        failures.push(
          `${screen.file} offers ${kind}, which ${adapter.name} refuses before signing ("${adapter.notOffered[kind]}"), ` +
            (how ? `and its check, ${how}, doesn't hold: ${broken}. ` : `without checking ${gateWords} first. `) +
            `Fix: build ${kind} in ${adapter.name} (move it into BuiltIntentKind), or check ${fixWords} before offering the control ` +
            'and say "not offered" where the venue doesn\'t offer it.',
        );
      }
    }
  }
  return { failures, notes, checked };
}

function walk(dir, keep, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, keep, found);
    else if (entry.isFile() && keep(full)) found.push(full);
  }
  return found;
}

export function loadRepo(root) {
  const adapters = [];
  const packages = join(root, 'packages');
  for (const pkg of existsSync(packages) ? readdirSync(packages, { withFileTypes: true }) : []) {
    const src = join(root, 'packages', pkg.name, 'src');
    const file = join(src, 'not-offered.ts');
    if (!pkg.isDirectory() || !existsSync(file)) continue;
    const notOffered = notOfferedOf(readFileSync(file, 'utf8'));
    if (!notOffered) continue;
    const code = walk(src, (f) => /\.[cm]?tsx?$/.test(f) && !/\.(test|spec)\.|\.testkit\.|\/fixtures\//.test(f))
      .map((f) => codeOf(readFileSync(f, 'utf8')))
      .join('\n');
    adapters.push({ name: `packages/${pkg.name}`, notOffered, code });
  }
  const screens = walk(
    join(root, SCREEN_ROOT),
    (f) => /\.[cm]?[jt]sx?$/.test(f) && !NOT_SCREEN.test(relative(root, f).split('\\').join('/')),
  ).map((f) => ({ file: relative(root, f).split('\\').join('/'), code: codeOf(readFileSync(f, 'utf8')) }));
  return { adapters, screens };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { adapters, screens } = loadRepo(process.cwd());
  if (adapters.length === 0) {
    console.error('venue-offer-scan: no real adapter found (packages/*/src/not-offered.ts): nothing to compare, refused.');
    process.exit(1);
  }
  const { failures, notes, checked } = scanOffers({ adapters, screens });
  for (const line of checked) console.log(`ok    ${line}`);
  for (const line of notes) console.log(`note  ${line}`);
  for (const line of failures) console.error(`FAIL  ${line}`);
  console.log(`venue-offer-scan: ${checked.length} checked, ${notes.length} noted, ${failures.length} failing`);
  process.exit(failures.length ? 1 : 0);
}
