const F = 'tooling/beta/beta-front.mjs';
const H = 'tooling/beta/beta-host.mjs';
const R = 'tooling/beta/beta-reports.mjs';
const T = 'tooling/beta/beta-testers.mjs';
const S = 'tooling/scripts/local-test-stack.mjs';
const TR = 'tooling/scripts/local-stack-services/trade.mjs';
const m = (id, hurt, file, what, ...edits) => ({ id, hurt, file, what, edits });
export default [
  m('Z01', 'TEST money on a real network', F, 'after the TEST money check refuses, the front still serves the app', [
    "if (state === 'down' || state === 'refused' || state === 'blocked') return 'closed';",
    "if (state === 'down' || state === 'blocked') return 'closed';",
  ]),
  m('Z02', 'launch journey', H, 'testers who only use the app are not counted, so the beta moves while they trade', [
    'seenSince: now - INVITED_RECENT_MS, seen: paths.seen })',
    'seenSince: now - INVITED_RECENT_MS })',
  ]),
  m('Z03', 'custody', H, 'a start that failed is recorded as being on the new settings', [
    'if (launched === 0) fs.writeFileSync(paths.settings',
    'fs.writeFileSync(paths.settings',
  ]),
  m('Z04', 'launch journey', H, 'every half hour the beta closes on testers although nothing changed', [
    'const warm = Boolean(before && (before.ok || before.answered));',
    'const warm = false;',
  ]),
  m('Z05', 'unproven version', H, 'a version whose start failed is served as up', [
    "if (launched !== 0) return { state: 'down', reason: `verify launch exited",
    "if (launched !== 0) return { state: 'up', reason: `verify launch exited",
  ]),
  m('Z06', 'unproven version', H, 'a version that changes the supervisor and fails cannot go back', [
    '      handover = target;\n      record();\n',
    '',
  ]),
  m('Z07', 'unproven version', H, 'the beta goes back to a commit that was never on main', [
    'throw new Error(`${sha.slice(0, 9)} is not on main: the beta goes back only to a commit main has had`);',
    ';',
  ]),
  m('Z08', 'unproven version', H, 'a repaired front is never started, the old one keeps running', [
    "if (action === 'none' || action === 'keep') return action;",
    "if (action !== 'install') return action;",
  ]),
  m('Z09', 'permissions', H, "another copy's chain is stopped with the beta's", [
    "    '--filter',\n    `label=${ANVIL_DIR_LABEL}=${dir}`,\n",
    '',
  ]),
  m('Z10', 'fault a person met', H, 'testers on one network are cut off as an attack', [
    '    LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS: BETA_WS_SOCKETS,\n',
    '',
  ]),
  m('Z12', 'honest', H, 'made-up help channels and rules are shown to testers', [
    "    LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS: 'off',\n    LOCAL_STACK_SUPPORT_MULE_POLICY: 'off',\n",
    '',
  ]),
  m('Z13', 'unproven version', S, 'a new version leaves the old services running', [
    "  if (!onCurrentBuild(rec, build)) return 'the new build';\n",
    '',
  ]),
  m('Z14', 'unproven version', S, 'a changed source is not built, the old build is served', [
    'return stampRepo === repo && stampEdits === edits && unchanged(stampHead, head);',
    'return stampRepo === repo && stampEdits === edits;',
  ]),
  m('Z15', 'unproven version', S, 'a new version starts on the old database shape', [
    '    SCHEMAS.filter((s) => toStart.some((d) => d.name === serviceOfSchema(s))),\n  );\n  return toStart;',
    '    SCHEMAS.filter((s) => !toStart.some((d) => d.name === serviceOfSchema(s))),\n  );\n  return toStart;',
  ]),
  m('Z16', 'permissions', S, 'the page goes out without its security headers', [
    'headers: () => customerSecurityHeaders() },',
    'headers: () => ({}) },',
  ]),
  m('Z18', 'lost data', H, 'the logs are never cut, so the disk fills and the beta stops', [
    'if (fs.statSync(file).size <= maxBytes) continue;',
    'if (fs.statSync(file).size > 0) continue;',
  ]),
  m('Z19', 'unproven version', H, 'a beta without a single price counts as ready', [
    'Number.isFinite(Number.parseFloat(t?.last)));\n  return priced.length\n    ? { ok: true, answered: true',
    't);\n  return priced.length\n    ? { ok: true, answered: true',
  ]),
  m('Z20', 'unproven version', H, 'a held version that fails sends testers back to the version that broke them', [
    "if (failed.state === 'up' || held || !good",
    "if (failed.state === 'up' || !good",
  ]),
  m('Z21', 'private words in public', R, 'one bad day files hundreds of public issues', [
    'let room = Math.max(0, REPORTS_PER_DAY - (opened.day === day ? (opened.count ?? 0) : 0));',
    'let room = 1e9;',
  ]),
  m('Z22', 'fault a person met', T, 'what happened to testers before the log was cut is lost', [
    'if (copiedAt !== null && (!cursor || fs.statSync(old).size >= offset)) readLinesFrom(old, cursor ? offset : 0, each);',
    '',
  ]),
  m('Z23', 'fault a person met', TR, 'the beta asks the venue too often, and its one address is refused for everybody', [
    "TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: '15000', TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE: '24'",
    "TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: '1000'",
  ]),
  m('Z24', 'unproven version', H, 'the settings changed and the beta stays on the old ones', [
    'const settingsNew = settingsChanged(paths, paidCeiling);',
    'const settingsNew = false;',
  ]),
  m('Z25', 'unproven version', S, 'a stopped-up indexer reads as healthy', [
    '/^(ok|absent|off)\\b/.test(String(r[3])))',
    '/^(ok|absent|off|HALTED)\\b/.test(String(r[3])))',
  ]),
  m('Z26', 'fault a person met', H, 'agents count as testers, so the beta never moves', [
    '.filter((t) => !agentsInvite(t)).length',
    '.length',
  ]),
];
