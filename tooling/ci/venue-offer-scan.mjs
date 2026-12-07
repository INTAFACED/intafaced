#!/usr/bin/env node
/**
 * VENUE OFFER SCAN: no customer screen offers an action a real venue adapter refuses, unless the screen checks first (#13125).
 *
 * The journeys run on the TEST simulator (packages/venue-sim), which builds every intent kind. A real adapter refuses some
 * kinds `not_offered` before anything is signed: its `NOT_OFFERED` record (packages/venue-hyperliquid/src/not-offered.ts).
 * A screen that sends such a kind without asking the venue first passes every journey and refuses a tester on the beta
 * partway through (a split order, isolated margin, the account mode, the dead-man timer, a dragged stop or target).
 *
 * For every intent kind a real adapter refuses, this finds each customer screen file (apps/customer/src, tests left out)
 * that sends it: an intent literal `kind: '<kind>'`, or the door call that sends it (`OFFER_GATES[kind].sentBy`). Each
 * such file must check the venue before it offers the control, by one of the two gates `OFFER_GATES` names for the kind:
 *
 *   - `field`: the venue descriptor's field that says whether the venue offers the kind (the door's `/venue/status`,
 *     packages/contracts/src/trade-venue-door.ts). The file reads it, or takes a prop its caller sets from it on one line
 *     (`together={ordersPerAction >= 2}`, the prop declared in the file). Holds only while the adapter declares no such
 *     field: an adapter that declares it while refusing the kind would make the screen offer it.
 *   - `read`: the venue's own read for the feature, which the screen shows when refused. A venue without the feature has
 *     no such read, so the door refuses it `not_offered` and the screen says so. Holds only while the adapter has no such
 *     read: an adapter that answers it lets the screen offer a control the adapter then refuses.
 *
 * A file whose gate doesn't hold fails, naming the screen, the kind, the adapter's reason and the fix: build the kind in
 * the adapter (move it into `BuiltIntentKind`), or check the descriptor before offering the control and say "not offered".
 * A kind a real adapter refuses that `OFFER_GATES` doesn't name fails too: name its gate before any screen sends it.
 *
 * `IN_FLIGHT` holds the screens whose kind an open issue is building in the adapter right now, each naming its issue; a
 * line stops mattering the day its kind leaves `NOT_OFFERED`, and the run prints it for removal then.
 *
 *   node tooling/ci/venue-offer-scan.mjs     (exit 0: every screen checks; exit 1: the failures, one per screen and kind)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Each kind a real adapter may refuse, with how a screen asks the venue before offering it. A kind the contract adds
 * that an adapter refuses fails the scan until it is named here.
 */
export const OFFER_GATES = {
  schedule_cancel: { field: 'scheduledCancel' },
  place_orders: { field: 'ordersPerAction' },
  // A screen's `moveTrigger` door call sends no `move_trigger` of its own: svc-trade's protections.ts `move` reads the
  // venue's movesTriggersInPlace and, where the venue moves none in place, places the new order and cancels the old.
  move_trigger: { field: 'movesTriggersInPlace' },
  set_position_mode: { field: 'positionModes' },
  move_position: { field: 'positionMoves' },
  update_isolated_margin: { read: 'isolatedMargin' },
  // A venue may list the sub-accounts it holds and still open none and move nothing into them (Hyperliquid's adapter):
  // its sub-accounts read says nothing about either action, its descriptor does.
  create_sub_account: { field: 'subAccountActions' },
  sub_account_transfer: { field: 'subAccountActions' },
  market_margin_transfer: { read: 'marketMargin' },
  set_account_mode: { read: 'accountMode' },
  vault_transfer: { read: 'vaults' },
  staking_transfer: { read: 'staking' },
  staking_delegate: { read: 'staking' },
};

/**
 * Screens that send a kind an open issue is building in the real adapter now, so main stays green while it lands. Only
 * these issues; each line names its own. A line whose kind no adapter refuses any more is printed for removal.
 */
export const IN_FLIGHT = [
  // #13104: Venue adapter: change the trading account's margin mode on the beta (`set_account_mode`).
  { file: 'apps/customer/src/features/trade/account/AccountMode.tsx', kind: 'set_account_mode', issue: 13104 },
];
export const IN_FLIGHT_ISSUES = [13102, 13103, 13104, 13105];

const SCREEN_ROOT = 'apps/customer/src';
const NOT_SCREEN = /\.(test|spec|testkit|fixtures|mock|stories)\.[cm]?[jt]sx?$|\/(harness|__tests__)\//;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A source's text with its comments removed, so a name in a comment checks nothing. */
export function codeOf(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
}

/** The kinds and reasons of one adapter's `export const NOT_OFFERED = { ... }`, or null when the file has none. */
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

/** True when an adapter's code declares a descriptor field (`name:` or `name?:` outside a comment). */
const declaresField = (code, field) => new RegExp(`(?<![\\w.])${esc(field)}\\??\\s*:`).test(code);
/** True when an adapter's code defines a read method `name(` (a class method, or an object's `name:` function). */
const definesRead = (code, read) =>
  new RegExp(`^\\s*(?:public\\s+|async\\s+)*${esc(read)}\\s*\\(|(?<![\\w.])${esc(read)}\\s*:\\s*(?:async\\s*)?(?:\\(|function)`, 'm').test(
    code,
  );

/** The kinds `code` (one screen file) sends: intent literals (a type member ends `;`, so it isn't one) and door calls. */
export function sentKinds(code, kinds) {
  const sent = new Set();
  for (const m of code.matchAll(/\bkind\s*:\s*(['"])([a-z_]+)\1(?!\s*;)/g)) if (kinds.has(m[2])) sent.add(m[2]);
  for (const kind of kinds) {
    const by = OFFER_GATES[kind]?.sentBy;
    if (by && new RegExp(`\\.${esc(by)}\\s*\\(`).test(code)) sent.add(kind);
  }
  return sent;
}

/** The props a caller sets from `field` on one line (`together={ordersPerAction >= 2}`). */
function propsFrom(screens, field) {
  const props = new Set();
  const re = new RegExp(`\\b([A-Za-z_]\\w*)=\\{[^\\n]*\\b${esc(field)}\\b`, 'g');
  for (const s of screens) for (const m of s.code.matchAll(re)) props.add(m[1]);
  return props;
}

/** How `code` checks `gate`, or null when it doesn't. */
function checkedBy(code, gate, screens) {
  if (gate.field) {
    if (new RegExp(`\\b${esc(gate.field)}\\b`).test(code)) return `reads ${gate.field}`;
    for (const prop of propsFrom(screens, gate.field))
      if (new RegExp(`\\b${esc(prop)}\\??\\s*:`).test(code)) return `takes ${prop}, set from ${gate.field}`;
    return null;
  }
  return new RegExp(`\\.${esc(gate.read)}\\s*\\(`).test(code) ? `reads the venue's ${gate.read}` : null;
}

/**
 * The scan. `adapters`: [{ name, notOffered: { kind: reason }, code }] (code: the adapter's sources, comments removed);
 * `screens`: [{ file, code }]. Returns { failures, notes, checked }.
 */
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

/** The real adapters (every package with a `src/not-offered.ts`) and the customer screens, read from `root`. */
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
