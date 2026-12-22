const F = 'tooling/beta/beta-front.mjs';
const H = 'tooling/beta/beta-host.mjs';
const R = 'tooling/beta/beta-reports.mjs';
const T = 'tooling/beta/beta-testers.mjs';
const L = 'tooling/beta/beta-limits.mjs';
const RF = 'tooling/beta/beta-refused.mjs';
const S = 'tooling/scripts/local-test-stack.mjs';
const SD = 'tooling/scripts/local-test-seed.mjs';
const MK = 'tooling/scripts/local-test-market.mjs';
const JS = 'tooling/scripts/journey-shards.mjs';
const TT = 'tooling/scripts/tooling-tests.mjs';
const V = 'tooling/scripts/verify-app.mjs';
const VN = 'tooling/scripts/local-test-venue.mjs';
const svc = (n) => `tooling/scripts/local-stack-services/${n}.mjs`;
const m = (id, hurt, file, what, ...edits) => ({ id, hurt, file, what, edits });
export default [
  // ---- the front
  m(
    'F01',
    'sign-in code',
    F,
    "a forged viewer header opens somebody else's mailbox",
    ["lk === 'accept-encoding' || lk === VIEWER_HEADER || lk === OWN_EMAIL_HEADER)", "lk === 'accept-encoding')"],
    ['headers[VIEWER_HEADER] = viewer;', 'headers[VIEWER_HEADER] ??= viewer;'],
  ),
  m('F02', 'sign-in code', F, 'without a beta login the mailbox believes the header the caller sent', [
    "    const viewer = viewerFromAccess(req.headers);\n    if (!viewer) return refuse(res, 403, 'sign in through",
    "    const viewer = viewerFromAccess(req.headers) ?? req.headers[VIEWER_HEADER];\n    if (!viewer) return refuse(res, 403, 'sign in through",
  ]),
  m(
    'F03',
    'sign-in code',
    F,
    'the own-code door answers for the address in the question, not the one signed in',
    ['if (!own || wanted !== own) return send(', 'if (!own || !wanted) return send('],
    ['[OWN_EMAIL_HEADER]: own }', '[OWN_EMAIL_HEADER]: wanted }'],
  ),
  m('F04', 'permissions', F, 'an address that only begins like my token counts as mine', [
    'return local === token || (local.startsWith(`${token}.`) && local.length > token.length + 1);',
    'return local.startsWith(token);',
  ]),
  m('F05', 'permissions', F, 'any domain is taken, so a stranger with a real address gets the mail', [
    'if (!token || at < 1 || e.slice(at + 1) !== TEST_DOMAIN) return false;',
    'if (!token || at < 1) return false;',
  ]),
  m('F06', 'permissions', F, 'a body the front cannot read is let through unchecked', [
    'if (input !== undefined && !namesOtherAddress(input, token, own)) return null;',
    'if (input === undefined || !namesOtherAddress(input, token, own)) return null;',
  ]),
  m('F07', 'permissions', F, 'the new address in an email change is no longer checked', [
    "['email', 'newEmail', 'identifier']",
    "['email', 'identifier']",
  ]),
  m('F08', 'permissions', F, 'the email change call is no longer watched', ["  'account.email.begin': 'other',\n", '']),
  m('F09', 'permissions', F, 'open registration without a code is reachable', [
    "REFUSED_CALLS = Object.freeze(['auth.register'])",
    'REFUSED_CALLS = Object.freeze([])',
  ]),
  m('F10', 'permissions', F, 'the registration refusal is walked around with %-encoding', [
    '    pathname = decodeURIComponent(raw);\n  } catch {\n    return raw.toLowerCase()',
    '    pathname = raw;\n  } catch {\n    return raw.toLowerCase()',
  ]),
  m('F11', 'permissions', F, 'a batched call hides the refused one', [
    "return pathname.slice(IDENTITY_TRPC.length).split(',');",
    'return [pathname.slice(IDENTITY_TRPC.length)];',
  ]),
  m('F12', 'permissions', F, 'a path with .. walks around the checks', [
    "  if (!normalPath(req.url)) return [400, 'text/plain; charset=utf-8', ODD_PATH_COPY];\n",
    '',
  ]),
  m('F13', 'permissions', F, 'a removed tester still gets into the app', [
    'if (viewer && Object.hasOwn(invited()?.revoked ?? {}, viewer)) return',
    'if (viewer && Object.hasOwn(invited()?.removed ?? {}, viewer)) return',
  ]),
  m('F14', 'permissions', F, 'a removed tester still opens live streams', [
    "    if (refusalOf(req)) return socket.end('HTTP/1.1 403 Forbidden\\r\\nConnection: close\\r\\nContent-Length: 0\\r\\n\\r\\n');\n",
    '',
  ]),
  m(
    'F15',
    'forged header',
    F,
    'a caller names their own address in x-forwarded-for',
    ['    if (FORWARDING.has(lk)) continue;\n', ''],
    ["if (caller) out['x-forwarded-for'] = caller;", "if (caller) out['x-forwarded-for'] ??= caller;"],
  ),
  m('F16', 'secret', F, "Cloudflare's login token reaches the app behind", [
    "    if (lk === 'cf-access-jwt-assertion') continue;\n    if (FORWARDING",
    '    if (FORWARDING',
  ]),
  m('F17', 'secret', F, "Cloudflare's login cookie reaches the app behind", [
    '.filter((p) => p && !/^CF_Authorization=/i.test(p) &&',
    '.filter((p) => p &&',
  ]),
  m('F18', 'permissions', F, 'another website may call as the tester (any Origin is rewritten)', [
    'if (out.origin === publicOrigin) out.origin = site.upstreamOrigin;',
    'if (out.origin) out.origin = site.upstreamOrigin;',
  ]),
  m('F19', 'permissions', F, 'an origin that only starts like ours is rewritten', [
    'if (out.origin === publicOrigin) out.origin',
    'if (out.origin?.startsWith(publicOrigin)) out.origin',
  ]),
  m('F20', 'email in log', F, "a tester's email is kept in the front's log", [
    "    .replace(/[^\\s@<>\"'`]+@[^\\s@<>\"'`]+/g, '<address>')\n",
    '',
  ]),
  m('F21', 'secret in log', F, 'a token in an error message is kept in the log', [
    "    .replace(/(?=[A-Za-z+/_=-]*\\d)[A-Za-z0-9+/_=-]{16,}/g, '<secret>')\n",
    '',
  ]),
  m('F22', 'code in log', F, 'a sign-in code in an error message is kept in the log', ["    .replace(/\\d{6,}/g, '<code>')\n", '']),
  m('F23', 'secret in log', F, 'the crash report is kept as sent', ['message: blanked(b.message),', "message: String(b.message ?? ''),"]),
  m('F24', 'secret in log', F, 'the whole address of the page, its question included, is kept', [
    'where: roomOf(b.where),',
    "where: String(b.where ?? '/'),",
  ]),
  m('F25', 'email in log', F, 'a failed sign-in keeps the whole question, email included', [
    'return decodeURIComponent(pathname.slice(IDENTITY_TRPC.length)).slice(0, 200);',
    'return decodeURIComponent(String(url).slice(IDENTITY_TRPC.length)).slice(0, 200);',
  ]),
  m('F26', 'permissions', F, "the front's log is readable by every user of the box", [
    'fs.appendFileSync(file, `${JSON.stringify({ time: Date.now(), ...event })}\\n`, { mode: 0o600 });',
    'fs.appendFileSync(file, `${JSON.stringify({ time: Date.now(), ...event })}\\n`);',
  ]),
  m('F27', 'sign-in', F, 'the session cookie loses Secure on the public address', [
    '{ secureCookies: req.headers.host === APP_PUBLIC_HOST }',
    '{ secureCookies: false }',
  ]),
  m('F28', 'permissions', F, 'the mailbox front answers under any host name', [
    "    if (!MAIL_HOSTS.has(req.headers.host ?? '')) return refuse(res, 403, 'forbidden host');\n",
    '',
  ]),
  m('F29', 'permissions', F, 'the app front answers under any host name', [
    "    if (!APP_HOSTS.has(req.headers.host ?? '')) return refuse(res, 403, 'forbidden host');\n",
    '',
  ]),
  m('F30', 'permissions', F, 'live streams open under any host name', [
    "    if (!APP_HOSTS.has(req.headers.host ?? ''))\n      return socket.end('HTTP/1.1 403 Forbidden\\r\\nConnection: close\\r\\nContent-Length: 0\\r\\n\\r\\n');\n",
    '',
  ]),
  m('F31', 'sign-in code', F, 'the tour code door answers for a viewer named in the question', [
    "const headers = { host: MAIL.upstreamHost, accept: 'application/json', [VIEWER_HEADER]: who };",
    "const headers = { host: MAIL.upstreamHost, accept: 'application/json', [VIEWER_HEADER]: new URL(req.url, 'http://f').searchParams.get('viewer') ?? who };",
  ]),
  m('F32', 'permissions', F, 'a removed tester still reaches the join site', [
    '    const refused = refusalOf(req);\n    if (refused) {\n      req.resume();\n      return send(res, ...refused);\n    }\n    const headers = appRequestHeaders(req.headers, { peer: req.socket.remoteAddress, site: JOIN',
    '    const headers = appRequestHeaders(req.headers, { peer: req.socket.remoteAddress, site: JOIN',
  ]),
  m('F33', 'sign-in', F, 'a WebSocket keeps the public origin, so svc-ws refuses the page', [
    'const headers = appRequestHeaders(req.headers, { upgrade: true, peer: req.socket.remoteAddress });',
    'const headers = { ...req.headers, host: APP.upstreamHost };',
  ]),
  m('F34', 'permissions', F, "one tester's answer is given to another", [
    'const kept = readAnswers(answersFile).viewers[who] ?? { answer: null };',
    'const kept = readAnswers(answersFile).viewers[who] ?? Object.values(readAnswers(answersFile).viewers)[0] ?? { answer: null };',
  ]),
  m('F35', 'sign-in', F, 'a body over the limit is passed on cut in two instead of refused', [
    "        failed(413, 'beta.request_too_large');\n        return refuse(res, 413, 'request too large');",
    '        return void forward().end(Buffer.concat(chunks));',
  ]),
  m('F36', 'sign-in', F, 'while the beta is being updated a page is passed to the stopped app', [
    'if (page && hold) return sendHold(req, res, hold, read);\n',
    '',
  ]),
  // ---- the host: mailbox
  m('H01', 'sign-in code', H, 'a mailbox shows the mail of anybody whose token starts like mine', [
    'return local === token || local.startsWith(`${token}.`);',
    'return local.startsWith(token);',
  ]),
  m('H02', 'sign-in code', H, 'an empty viewer sees every code', [
    'return (viewer === undefined ? rows : viewerRows(rows, viewer)).reverse()',
    'return (!viewer ? rows : viewerRows(rows, viewer)).reverse()',
  ]),
  m('H03', 'sign-in code', H, 'the own-code door gives the newest code of anybody', [
    "      String(r.email ?? '').toLowerCase() === email &&\n",
    '',
  ]),
  m('H04', 'sign-in code', H, 'the mailbox believes the email header without checking it against the viewer', [
    'return email && viewer !== undefined && viewerToken(email) === String(viewer) ? email : null;',
    'return email && viewer !== undefined ? email : null;',
  ]),
  m('H05', 'sign-in code', H, 'a removed tester still reads codes', [
    'if (viewer !== undefined && readRevoked(paths.invited).has(String(viewer))) {',
    'if (viewer !== undefined && !readInvited(paths.invited).has(String(viewer)) && readRevoked(paths.invited).size < 0) {',
  ]),
  m('H06', 'sign-in code', H, 'the mailbox listens on every network of the box', [
    "server.listen(port, '127.0.0.1');\n  return server;",
    'server.listen(port);\n  return server;',
  ]),
  m(
    'H07',
    'sign-in code',
    H,
    '/code answers without a viewer',
    [
      "        viewer === undefined\n          ? null\n          : url.searchParams.get('own') === '1'",
      "        viewer === undefined\n          ? tourCode(text, url.searchParams.get('viewer'), purposes)\n          : url.searchParams.get('own') === '1'",
    ],
    ['res.writeHead(viewer === undefined ? 403 : found ? 200 : 404, {', 'res.writeHead(found ? 200 : 404, {'],
  ),
  m('H08', 'permissions', H, 'the beta takes new testers while its wallets are TEST ones', [
    "return provider === 'turnkey'\n    ? null\n    :",
    "return provider === 'turnkey' || provider === 'test'\n    ? null\n    :",
  ]),
  m('H09', 'sign-in code', H, 'password reset links are handed to the tour', [
    "['signup-code', 'login-code', 'new-device-code']",
    "['signup-code', 'login-code', 'new-device-code', 'password-reset']",
  ]),
  // ---- the host: which version is served
  m('H10', 'unproven version', H, 'a cancelled or timed-out run counts as passed', [
    "if (run.conclusion !== 'success') return",
    "if (run.conclusion === 'failure') return",
  ]),
  m('H11', 'unproven version', H, 'only the journeys judge, not CI', ["['real-app-journeys.yml', 'ci.yml']", "['real-app-journeys.yml']"]),
  m('H12', 'unproven version', H, "a judge's oldest run speaks, not its newest", [
    'const run = newestFirst(runs[judge]).find((r) => r.head_sha === sha);',
    'const run = newestFirst(runs[judge]).findLast((r) => r.head_sha === sha);',
  ]),
  m('H13', 'unproven version', H, 'going back or keeping skips the question whether that version passed', [
    'const askGate = askedTo && askedTo !== head ? gateWith(askedTo) : null;',
    'const askGate = null;',
  ]),
  m('H14', 'unproven version', H, 'a refused version is tried again on testers', [
    'if (head === target || !due || target === refused) return',
    'if (head === target || !due) return',
  ]),
  m('H15', 'unproven version', H, 'a version that did not come up is remembered as the good one', [
    "if (status.state === 'up') good = status.sha;",
    'good = status.sha;',
  ]),
  m('H16', 'unproven version', H, 'a keep on a refused version is honoured', [
    'if (!keep?.sha || keep.sha === refused) return null;',
    'if (!keep?.sha) return null;',
  ]),
  m('H17', 'unproven version', H, 'the beta slides back past the version it serves', [
    "    if (sha === served) return { sha, run, why: 'its version: none after it on main has passed everything yet' };\n",
    '',
  ]),
  m('H18', 'unproven version', H, 'a failed version stays up instead of going back', [
    "if (failed.state === 'up' || held || !good || good === target) return failed;",
    "if (failed.state !== 'refused' || held || !good || good === target) return failed;",
  ]),
  m('H19', 'unproven version', H, 'when GitHub does not answer, the newest main is taken', [
    "return { sha: null, why: `main's runs are unread (${e.message}), so the beta stays` };",
    "return { sha: git(HERE, 'rev-parse', 'origin/main').stdout.trim(), why: `main's runs are unread (${e.message})` };",
  ]),
  m('H20', 'unproven version', H, 'a judge that has not run is skipped', [
    'if (!run) return { ok: false, why: `${judge} has not run on ${short}` };',
    'if (!run) continue;',
  ]),
  // ---- the host: money and custody
  m('H21', 'sanctions', H, 'no sanctions file, and the beta starts anyway', ["  if (!screening) return 'blocked';\n", '']),
  m('H22', 'TEST money on a real network', H, 'the funds check fails and the stack stays up', [
    'if (!check.ok) {\n      await stopStack(paths, run, reapAnvil);',
    'if (!check.ok && launched !== 0) {\n      await stopStack(paths, run, reapAnvil);',
  ]),
  m('H23', 'TEST money on a real network', H, "Hyperliquid's real network is on the allow list", [
    'export const BETA_ROUND_HOSTS = Object.freeze(new Set([...BETA_OWN_HOSTS,',
    "export const BETA_ROUND_HOSTS = Object.freeze(new Set([...BETA_OWN_HOSTS, 'api.hyperliquid.xyz',",
  ]),
  m('H24', 'TEST money on a real network', H, "Base's real network is on the hosted allow list", [
    "'sepolia.base.org', 'sepolia-rollup",
    "'sepolia.base.org', 'mainnet.base.org', 'sepolia-rollup",
  ]),
  m('H25', 'custody', H, 'the beta runs custody on', [
    'LOCAL_STACK_CUSTODY_LAYER: LAUNCH_CUSTODY_LAYER,',
    "LOCAL_STACK_CUSTODY_LAYER: 'on',",
  ]),
  m('H26', 'custody', H, 'a ledger that does not say its custody passes the check', [
    "const unlike = carriers.filter(([, r]) => (r.custodyLayer ?? 'on') !== custody);",
    'const unlike = carriers.filter(([, r]) => (r.custodyLayer ?? custody) !== custody);',
  ]),
  m('H27', 'custody', H, 'no ledger record at all passes the custody check', [
    "if (!carriers.some(([name]) => name === 'ledger')) findings.push(",
    "if (!carriers.some(([name]) => name === 'ledger')) passes.push(",
  ]),
  m('H28', 'custody', H, 'the round no longer asks for custody at all', [
    'check: (state, link) => checkStack(state, link, BETA_ROUND_HOSTS, BETA_CUSTODY),',
    'check: (state, link) => checkStack(state, link, BETA_ROUND_HOSTS),',
  ]),
  m('H29', 'custody', H, 'a custody-on book is served by a custody-off ledger', [
    'return layer === custody ? null : layer;',
    'return null;',
  ]),
  m('H30', 'lost data', H, "the testers' database is deleted instead of moved aside", [
    '  fs.renameSync(from, to);\n  return `custody:',
    '  fs.rmSync(from, { recursive: true, force: true });\n  return `custody:',
  ]),
  m('H31', 'lost data', H, "the beta's database is no longer crash-safe, and an unclean stop wipes it", [
    "  LOCAL_STACK_PG_DURABLE: '1',\n",
    '',
  ]),
  m('H32', 'spending', H, 'the monthly ceiling of paid signatures is not passed on', [
    '...(ceiling === null ? {} : { LOCAL_STACK_PAID_SIGNATURES_PER_MONTH: String(ceiling) }),',
    '',
  ]),
  m('H33', 'permissions', H, 'a service that listens on the whole network passes', [
    "host.startsWith('127.') || host === '::1' ||",
    "host.startsWith('127.') || host === '0.0.0.0' || host === '::' || host === '::1' ||",
  ]),
  m('H34', 'honest', H, 'the page without the TEST banner passes', [
    'else if (!page.includes(BANNER_MARK)) findings.push(',
    'else if (!page.includes(BANNER_MARK)) passes.push(',
  ]),
  m('H35', 'secret in log', H, 'the funds check prints the whole address, password included', [
    'out.push({ key, scheme: m[1].toLowerCase(), host });',
    'out.push({ key, scheme: m[1].toLowerCase(), host: m[0].slice(m[1].length + 3) });',
  ]),
  m('H36', 'secret in log', H, "the round log lists the stack's whole environment", [
    '`settings: ${settingsLine(paths, paidCeiling)} are new',
    '`settings: ${JSON.stringify(env)} are new',
  ]),
  m('H37', 'honest', H, 'made-up TEST markets are shown on the beta', [
    "LOCAL_STACK_TEST_MARKETS: 'off'",
    "LOCAL_STACK_TEST_MARKETS: 'on'",
  ]),
  m('H38', 'backup', H, 'the daily backup never runs', [
    'if (!backupDue({ record, now, at: process.env.BETA_BACKUP_AT ?? BETA_BACKUP_AT })) return;',
    'if (record) return;',
  ]),
  m('H39', 'sign-in', H, 'the public address is missing, so passkeys are made for localhost', [
    '    LOCAL_STACK_PUBLIC_ORIGIN: PUBLIC_ORIGIN,\n',
    '',
  ]),
  m('H40', 'launch journey', H, 'the beta moves while testers trade', [
    '    updatedAt: prev.updatedAt,\n    at: process.env.BETA_MOVE_AT',
    '    updatedAt: null,\n    at: process.env.BETA_MOVE_AT',
  ]),
  m('H41', 'permissions', H, "a tester's round asks for whatever wallet email is in the file", [
    'return email.startsWith(AGENTS_INVITE_PREFIX) && /^[a-z0-9._-]{1,120}@local-test\\.invalid$/.test(email) ? email : null;',
    'return email || null;',
  ]),
  // ---- reports, testers, limits, refused
  m('R01', 'private words in public', R, "a tester's own help words are posted in the public repository", [
    "`The tester's own words stay on the box (this repo is public). ${READ_ON_BOX}`",
    '`They wrote: ${h.subject} ${h.body}. ${READ_ON_BOX}`',
  ]),
  m('R02', 'private words in public', R, 'a crash report can break out of its quotes and ping people', [
    "    .replace(/[`\\r\\n]+/g, ' ')\n    .slice(0, WORDS_MAX)}\\``;",
    '    .slice(0, WORDS_MAX)}\\``;',
  ]),
  m('R03', 'fault a person met', R, 'a stuck tester is never reported', [
    "if (row.stuck && row.stuckKind !== 'idle') {",
    "if (row.stuck && row.stuckKind === 'refused') {",
  ]),
  m('T01', 'permissions', T, 'accounts that were never invited are listed', [
    '    .filter((u) => invitedOwner(u.email, tokens))\n    .map((user) => {',
    '    .map((user) => {',
  ]),
  m('T02', 'email in log', T, "a tester's email is in the report", [
    '    accountId: user.id,\n    stages:',
    '    accountId: user.email ?? user.id,\n    stages:',
  ]),
  m('T03', 'fault a person met', T, 'a call that failed with 5xx is not counted as trouble', [
    '.find((c) => c.at >= (progressAt ?? 0) && (c.status >= 500 ||',
    '.find((c) => c.at >= (progressAt ?? 0) && (c.status > 599 ||',
  ]),
  m('L01', 'spending', L, 'the paid signature warning always reads zero', [
    'const count = last.month === month ? last.count : 0;',
    'const count = last.month === month ? 0 : last.count;',
  ]),
  m('L02', 'money', L, 'a funder that cannot be read says ok', [
    "if (free == null) return { name, state: 'unread',",
    "if (free == null) return { name, state: 'ok',",
  ]),
  m('L03', 'backup', L, 'a missing backup is not in the limits', [
    '...(paths.backupRecord ? [backupLimit(readJson(paths.backupRecord), now, readJson(paths.backupOffBox))] : []),',
    '',
  ]),
  m('RF01', 'unproven version', RF, 'nobody hears that main was refused', [
    'if (!refused || !stuckOn) return actions;',
    'if (!refused || stuckOn) return actions;',
  ]),
  // ---- the stack: keys and settings
  m('S01', 'service key', svc('ws'), 'the public stream server holds the internal service secret', [
    "      'INTERNAL_SERVICE_SECRET',\n",
    '',
  ]),
  m('S02', 'service key', svc('edge'), "edge is given the stream server's key", [
    'IDENTITY_OWNERSHIP_SECRET: secrets.edgeAuthority,',
    'IDENTITY_OWNERSHIP_SECRET: secrets.wsAuthority,',
  ]),
  m('S03', 'secret', S, 'the secrets file is readable by every user', [
    '  fs.writeFileSync(file, text, { mode: 0o600 });\n  fs.chmodSync(file, 0o600);',
    '  fs.writeFileSync(file, text);',
  ]),
  m('S04', 'sanctions', S, 'a sanctions file without regions is taken as no list, silently', [
    '    throw new Error(`${SCREENING_FILE} needs non-empty string fields "regions" and "source"`);',
    '    return {};',
  ]),
  m('S05', 'sanctions', svc('identity'), 'the list of sanctioned people is off unless asked for', [
    "...(process.env.LOCAL_STACK_IDENTITY_SANCTIONS_LIST === 'off'",
    "...(process.env.LOCAL_STACK_IDENTITY_SANCTIONS_LIST !== 'on'",
  ]),
  m(
    'S06',
    'service key',
    S,
    "the owner's wallet keys are missing and the service starts",
    ['  if (missing.length) throw new Error(`${why} needs', '  if (missing.length === names.length + 1) throw new Error(`${why} needs'],
    [
      'return Object.fromEntries(names.map((n) => [n, parsed[n].trim()]));',
      "return Object.fromEntries(names.map((n) => [n, String(parsed?.[n] ?? '').trim()]));",
    ],
  ),
  m('S07', 'secret in log', S, "the message about a missing key prints the owner's other keys", [
    "needs ${missing.join(', ')} in ${file} (the owner",
    "needs ${missing.join(', ')} in ${file}: ${JSON.stringify(parsed)} (the owner",
  ]),
  m('S08', 'custody', svc('ledger'), 'the ledger always runs custody on', [
    'LEDGER_CUSTODY_LAYER: startCustodyLayer(),',
    "LEDGER_CUSTODY_LAYER: 'on',",
  ]),
  m('S09', 'custody', svc('pay'), 'payments always run custody on', [
    "LEDGER_CUSTODY_LAYER: process.env.LOCAL_STACK_PAY_CUSTODY_LAYER === 'off' ? 'off' : startCustodyLayer(),",
    "LEDGER_CUSTODY_LAYER: process.env.LOCAL_STACK_PAY_CUSTODY_LAYER === 'off' ? 'off' : 'on',",
  ]),
  m('S10', 'custody', svc('trade'), 'trade forgets the custody switch', ['    LEDGER_CUSTODY_LAYER: startCustodyLayer(),\n', '']),
  m('S11', 'forged header', S, 'the page server passes on a forged principal header', [
    "    if ((lk.startsWith('x-intafaced-') && !CLIENT_SIGNING_HEADERS.has(lk)) || lk.startsWith('x-service-')) continue;\n",
    '',
  ]),
  m('S12', 'forged header', S, 'the page server passes on forged x-service- headers', [
    "|| lk.startsWith('x-service-')) continue;",
    ') continue;',
  ]),
  m('S13', 'forged header', S, 'off the beta a caller names their own address', [
    'return behindFront && prior ? `${prior}, ${peer}` : peer;',
    'return prior ? `${prior}, ${peer}` : peer;',
  ]),
  m('S14', 'permissions', S, 'the page server answers under any host name', [
    '    if (host !== `${HOST}:${port}` && host !== `localhost:${port}`) {\n      res.writeHead(403);\n      return void res.end();\n    }\n',
    '',
  ]),
  m('S15', 'secret', S, 'the page server gives out hidden files', [
    "    if (rel.split(path.sep).some((seg) => seg.startsWith('.'))) return send(res, 404, 'text/plain; charset=utf-8', 'not found');\n",
    '',
  ]),
  m('S16', 'secret', S, 'a link in the build gives out files from outside it', [
    "        if (!insideDir(dist, real)) return send(res, 404, 'text/plain; charset=utf-8', 'not found');\n",
    '',
  ]),
  m('S17', 'secret', S, 'a hidden folder such as ~/.ssh may be served as the app', [
    '  if (hidden) return { error: `${dir} is inside a hidden folder (${hidden}); those are never served` };\n',
    '',
  ]),
  m('S18', 'secret', S, "every service gets the machine's whole environment, tokens included", [
    'function baseEnv() {\n  return {\n',
    'function baseEnv() {\n  return {\n    ...process.env,\n',
  ]),
  m('S19', 'secret', S, "the page server gets the machine's whole environment", [
    '  return {\n    ...baseEnv(),\n    CUSTOMER_WS_URL:',
    '  return {\n    ...env,\n    ...baseEnv(),\n    CUSTOMER_WS_URL:',
  ]),
  m('S20', 'sign-in', svc('identity'), 'passkeys on the beta are made for localhost', [
    "WEBAUTHN_RP_ID: PUBLIC_ORIGIN ? new URL(PUBLIC_ORIGIN).hostname : 'localhost',",
    "WEBAUTHN_RP_ID: 'localhost',",
  ]),
  m('S21', 'permissions', svc('edge'), 'edge takes calls from any website', [
    '`${CUSTOMER_ORIGIN},${CUSTOMER_LOCALHOST_ORIGIN},${INVITATION_ORIGIN}`',
    '`${CUSTOMER_ORIGIN},${CUSTOMER_LOCALHOST_ORIGIN},${INVITATION_ORIGIN},*`',
  ]),
  m('S22', 'forged header', svc('edge'), 'edge trusts any proxy', ["EDGE_TRUST_PROXY: '127.0.0.1'", "EDGE_TRUST_PROXY: '0.0.0.0/0'"]),
  m('S23', "a founder's second factor", S, 'the founders are not pinned in identity', [
    '  return founderIdentityEnv(vault);',
    '  return {};',
  ]),
  m('S24', 'sign-in', svc('identity'), 'a new browser is no longer asked for a code', [
    "    IDENTITY_NEW_DEVICE_CHECK: testValue('IDENTITY_NEW_DEVICE_CHECK'),\n",
    '',
  ]),
  m('S25', 'sign-in', S, 'on the public beta every old account trusts one shared browser key', [
    '    publicOrigin: publicOrigin(),\n    durable:',
    '    publicOrigin: null,\n    durable:',
  ]),
  m('S26', 'TEST money on a real network', S, "the page may call Hyperliquid's real network", [
    "HL_TESTNET_READ_ORIGIN = 'https://api.hyperliquid-testnet.xyz'",
    "HL_TESTNET_READ_ORIGIN = 'https://api.hyperliquid.xyz'",
  ]),
  m('S27', 'outside contact', svc('trade'), 'every test stack calls outside data sources unless told not to', [
    "return process.env.LOCAL_STACK_DESK_OUTSIDE_SOURCES === 'on' ? name : '';",
    "return process.env.LOCAL_STACK_DESK_OUTSIDE_SOURCES !== 'off' ? name : '';",
  ]),
  m('S28', 'spending', svc('protocol'), 'the paid signature ceiling does not reach the wallet service', [
    '...(process.env.LOCAL_STACK_PAID_SIGNATURES_PER_MONTH',
    '...(process.env.LOCAL_STACK_PAID_SIGNATURES_MONTHLY',
  ]),
  m('S29', 'permissions', S, "the whole TEST wallet provider is reachable from the page's address", [
    "if (!/^\\/client\\/[a-z]+$/.test(rest) || req.method !== 'POST')",
    "if (req.method !== 'POST')",
  ]),
  m(
    'S30',
    'permissions',
    S,
    'a private answer of the API may be cached',
    [
      "typeof upstream === 'string' && upstream.length > 0 ? upstream : 'no-store'",
      "typeof upstream === 'string' && upstream.length > 0 ? upstream : 'no-store'",
    ],
    ['return pathname === STATUS_BADGE_PATH && typeof', 'return typeof'],
  ),
  m('S31', 'secret in log', S, 'a blocked page is logged with its question, tokens included', [
    "      page: String(r['document-uri'] ?? r.documentURL ?? '')\n        .replace(/[?#].*$/, '')\n",
    "      page: String(r['document-uri'] ?? r.documentURL ?? '')\n",
  ]),
  m('S32', 'sign-in', S, 'the wallet signing page is served without its security headers', [
    "res.writeHead(200, { ...signingSecurityHeaders(), 'content-type'",
    "res.writeHead(200, { 'content-type'",
  ]),
  m('S33', 'permissions', S, 'the public address may be plain http', [
    "if (!url || url.protocol !== 'https:' || url.origin !== raw)",
    'if (!url || url.origin !== raw)',
  ]),
  m('S34', 'service key', S, "the console's session key is the internal service secret", [
    'ADMIN_SESSION_SECRET: secrets.adminSession,',
    'ADMIN_SESSION_SECRET: secrets.internal,',
  ]),
  m('S35', 'outside contact', VN, 'any stack may reach the live test network', [
    "(env[LIVE_TEST_NETWORK_SWITCH] ?? '').trim() === 'on') return null;",
    "(env[LIVE_TEST_NETWORK_SWITCH] ?? 'on').trim() !== 'off') return null;",
  ]),
  m('S36', 'custody', S, 'a service on old settings, custody included, is left running', [
    'return rec?.settings === settings;',
    'return !rec?.settings || rec.settings === settings || true;',
  ]),
  m('S37', 'lost data', S, 'a new TEST chain also empties the wallet service', [
    "[{ service: 'indexer', schema: 'indexer' }]",
    "[{ service: 'indexer', schema: 'indexer' }, { service: 'protocol', schema: 'protocol' }]",
  ]),
  m('S38', 'lost data', S, 'a crash-safe database is wiped after an unclean stop', [
    'if (!pgDurable() && fs.existsSync(',
    'if (fs.existsSync(',
  ]),
  m('S39', 'unproven version', S, 'a service that is down counts as healthy', [
    '/^(ok|absent|off)\\b/.test(String(r[3])))',
    '/^(ok|absent|off|DOWN|HALTED)\\b/.test(String(r[3])))',
  ]),
  m('S40', 'unproven version', S, 'a service that does not answer is called absent', [
    'r.status !== 200 ? `DOWN (${r.status})`',
    "r.status !== 200 ? 'absent'",
  ]),
  m('S41', 'permissions', S, 'a stranger on the port is taken for our service', [
    "return portInUse ? 'refuse' : 'start';",
    "return portInUse ? 'ready' : 'start';",
  ]),
  m('S42', 'unproven version', S, 'a page without the TEST banner is ready', [
    "return text.includes(banner) ? 'ready' : 'restart';",
    "return 'ready';",
  ]),
  m('S43', 'service key', S, 'a service missing from the key list starts without a key', [
    "  'svc-p2p',\n  'svc-pay',\n  'svc-protocol',",
    "  'svc-p2p',\n  'svc-protocol',",
  ]),
  m('S44', 'service key', S, 'a stored key that does not match its public half is kept', [
    "return crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url') === k.x;",
    'return Boolean(priv);',
  ]),
  m('S45', 'service key', S, 'missing keys are skipped and the services start without them', [
    '  if (missing.length)\n    throw new Error(`LOCAL_STACK_S2S=dual: no stack key',
    '  if (missing.length) return {};\n  if (missing.length)\n    throw new Error(`LOCAL_STACK_S2S=dual: no stack key',
  ]),
  m('S46', 'custody', S, 'a TEST balance is put on a customer account with custody off', [
    "  if (who !== 'house' && stackCustodyOff(STATE)) fail(custodyOffRefusal(`local:fund ${asset} to ${who}`), 3);\n",
    '',
  ]),
  m('S47', 'float money', S, 'the funded amount goes through a float', [
    "amount: formatAmount(e.amount) })),\n  };\n  const ledgerUrl = urlOf('ledger');",
    "amount: String(Number(formatAmount(e.amount))) })),\n  };\n  const ledgerUrl = urlOf('ledger');",
  ]),
  m('S48', 'double credit', S, 'the same --ref books twice', [
    '  const railRef = ref\n    ? `LOCAL-TEST-${ref}`',
    "  const railRef = ref\n    ? `LOCAL-TEST-${ref}-${crypto.randomBytes(3).toString('hex')}`",
  ]),
  m('S49', 'lost reply', S, 'a lost reply is not asked again', [
    '  await wait(pauseMs);\n  return send();',
    "  await wait(pauseMs);\n  throw new Error('no reply');",
  ]),
  m('S50', 'double credit', S, 'the same chain deposit gets a new transaction id each time', [
    'update(`local-test-chain-deposit:${address}:${label}`)',
    'update(`local-test-chain-deposit:${address}:${label}:${Date.now()}:${Math.random()}`)',
  ]),
  m('S51', 'permissions', S, 'funding does not check that the database is the local one', [
    "    fail('refusing: database is not 127.0.0.1 on the local test stack port');\n",
    '',
  ]),
  m(
    'S52',
    'permissions',
    S,
    "another agent's stack is stopped while its owner lives",
    ['if (!claim?.repo || alive(claim.pid)) return false;', 'if (!claim?.repo) return false;'],
    ['    if (id && (!claim.owner.startedAt || Math.abs(id.startedAt - claim.owner.startedAt) < 2000)) return false;\n', ''],
  ),
  m('S53', 'permissions', S, 'the page may talk to any address (Content-Security-Policy)', [
    "connectSrc: `'self' http://localhost:${PORTS.edge}${walletReads}`",
    "connectSrc: `'self' https: http://localhost:${PORTS.edge}${walletReads}`",
  ]),
  m('S54', 'permissions', svc('protocol'), 'a TEST wallet provider answers although the owner’s was asked for', [
    "              PROTOCOL_EMBEDDED_WALLET_PROVIDER: 'turnkey',",
    "              PROTOCOL_EMBEDDED_WALLET_PROVIDER: 'TEST:test',",
  ]),
  m('S55', 'custody', S, 'the venue is not strict with custody off', [
    "startCustodyLayer(env) === 'off');\n  return {",
    "startCustodyLayer(env) === 'on');\n  return {",
  ]),
  m('S56', 'sign-in', svc('identity'), 'sign-in codes never expire', [
    "    IDENTITY_LOGIN_CODE_TTL_SECONDS: testValue('IDENTITY_LOGIN_CODE_TTL_SECONDS'),\n",
    '',
  ]),
  // ---- the seed
  m(
    'D01',
    'TEST money on a real network',
    SD,
    'the seed runs without LOCAL_TEST=1',
    ['if (env.LOCAL_TEST === undefined) {', "if (env.LOCAL_TEST === 'never') {"],
    ["if (env.LOCAL_TEST !== '1') {", "if (env.LOCAL_TEST === '0') {"],
  ),
  m('D02', 'TEST money on a real network', SD, 'the seed runs in production', [
    "  if (env.NODE_ENV === 'production') throw new GuardError('refusing: NODE_ENV is \"production\". This script is local-only.');\n",
    '',
  ]),
  m(
    'D03',
    'TEST money on a real network',
    SD,
    'the seed writes to a database elsewhere',
    ["  if (host !== '127.0.0.1' && host !== 'localhost') {\n    throw", "  if (host === 'never') {\n    throw"],
    ["    if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {", "    if (parsed.hostname === 'never') {"],
  ),
  m('D04', 'TEST money on a real network', SD, 'APP_ENV staging is let through', [
    "env.APP_ENV !== 'dev' && env.APP_ENV !== 'test') {",
    "env.APP_ENV === 'production') {",
  ]),
  m('D05', 'custody', SD, 'customer pools and loans are seeded with custody off', [
    "const off = custodyLayer === 'off';\n  const earn",
    "const off = custodyLayer === 'never';\n  const earn",
  ]),
  m('D06', 'custody', SD, 'a reserve is funded with custody off', [
    "if (plan.custodyLayer === 'off' && CUSTODY_ON_ONLY_COMMANDS.has(parsed.command))",
    "if (plan.custodyLayer === 'never' && CUSTODY_ON_ONLY_COMMANDS.has(parsed.command))",
  ]),
  m('D07', 'float money', SD, 'seeded amounts go through a float', [
    '      amount: formatAmount(entry.amount),\n    })),',
    '      amount: Number(formatAmount(entry.amount)),\n    })),',
  ]),
  m('D08', 'double credit', SD, 'the TEST deposit is booked again on every start', [
    'railRef: `LOCAL-TEST-seed-funder-${slug}-v1`,',
    'railRef: `LOCAL-TEST-seed-funder-${slug}-${Date.now()}`,',
  ]),
  m('D09', 'TEST money on a real network', SD, 'a venue that does not say TEST is taken', [
    "  if (info?.label !== 'TEST') throw new GuardError('refusing: the venue on the TEST venue port does not say it is TEST');\n",
    '',
  ]),
  m('D10', 'TEST money on a real network', SD, 'any marker file will do', [
    'if (!marker || marker.kind !== MARKER_KIND) {',
    'if (!marker) {',
  ]),
  m('D11', 'honest', SD, 'TEST money loses its label in the ledger', [
    'meta: { ...request.meta, label: FUNDS_LABEL },',
    'meta: { ...request.meta },',
  ]),
  m('D12', 'custody', SD, 'the custody switch is not read, so it counts as on', [
    "      : custodyLayerOf(io.existsSync(recordsPath) ? readJson(io, recordsPath, 'run/processes.json') : {});",
    "      : 'on';",
  ]),
  // ---- the market maker
  m(
    'M01',
    'TEST money on a real network',
    MK,
    'the market maker trades on another machine',
    ["if (u.protocol !== 'http:' || u.hostname !== LOCAL_HOST) throw", "if (u.protocol !== 'http:' && u.protocol !== 'https:') throw"],
    ['    if (!ports.has(u.port)) throw new GuardError(', '    if (!ports.size) throw new GuardError('],
  ),
  m('M02', 'TEST money on a real network', MK, "the market maker trades on a port that is not the stack's", [
    '    if (!ports.has(u.port)) throw new GuardError(',
    '    if (!ports.size) throw new GuardError(',
  ]),
  m('M03', 'custody', MK, 'the market maker funds accounts with custody off', [
    'if (CUSTODY_ON_ONLY.has(cmd) && stackCustodyOff(p.stateDir)) {',
    "if (cmd === 'history' && stackCustodyOff(p.stateDir)) {",
  ]),
  m('M04', 'float money', MK, 'prices are read through a float', [
    "  if (frac.length > SCALE_DIGITS) throw new Error(`more than ${SCALE_DIGITS} decimal places: ${text}`);\n  return BigInt(whole) * ONE + BigInt(frac.padEnd(SCALE_DIGITS, '0'));",
    '  return BigInt(Math.round(Number(text) * 1e8));',
  ]),
  m('M05', 'double credit', MK, 'the top-up is booked again on every pass', [
    "const ref = `MM-${who}-${asset}-${nowIso().slice(0, 13).replace(/[-:T]/g, '')}`;",
    'const ref = `MM-${who}-${asset}-${Date.now()}`;',
  ]),
  m('M06', 'TEST money on a real network', MK, 'any marker file will do', [
    "  if (marker?.kind !== MARKER_KIND) throw new GuardError('refusing: marker file is not a local test stack marker');\n",
    '',
  ]),
  m('M07', 'launch journey', MK, 'the crossing order no longer checks what it meets, so it hits a person', [
    '  if (!Array.isArray(first) || !same(first[0], top.price) || !same(first[1], top.amount)) return null;\n',
    '',
  ]),
  // ---- which walks run
  m('J01', 'a walk that does not run', JS, 'walks past the last machine are dropped', [
    'return plan.length > MAX_SHARDS ? planShards(files, durations, targetMs * 1.2, custodyOf) : plan;',
    'return plan.slice(0, MAX_SHARDS);',
  ]),
  m('J02', 'a walk that does not run', JS, 'walks that belong to no single journey are left out', [
    'return id === null || launch.has(id);',
    'return launch.has(id);',
  ]),
  m('J03', 'custody', JS, 'custody on and off share a machine', [
    'for (const [, group] of [...Map.groupBy(files, custodyOf)].sort(([a], [b]) => a.localeCompare(b))) {',
    'for (const group of files.length ? [files] : []) {',
  ]),
  m('J04', 'a walk that does not run', JS, 'a misspelt walk is dropped without a word', [
    "  if (unknown.length) throw new Error(`not a journey file under ${JOURNEY_DIR}: ${unknown.join(', ')}`);\n  return [...new Set(wanted)].sort();",
    '  return [...new Set(wanted.filter((f) => known.has(f)))].sort();',
  ]),
  m('J05', 'a walk that does not run', JS, 'walks in a folder below are not found', [
    '    .readdirSync(dir, { recursive: true })',
    '    .readdirSync(dir)',
  ]),
  m('J06', 'a walk that does not run', JS, 'a file name that is a pattern is accepted', [
    '  if (odd) throw new Error(',
    '  if (odd && files.length === 0) throw new Error(',
  ]),
  m('J07', 'a walk that does not run', JS, 'a walk with no timing is dropped', [
    '  for (const file of [...files].sort().sort(',
    '  for (const file of files.filter((f) => durations.get(f) > 20_000).sort().sort(',
  ]),
  m('J08', 'a walk that does not run', JS, 'a pull request with an empty list runs nothing', [
    "  if (wanted.length === 0) throw new Error('the journeys input names no journey file');\n",
    '',
  ]),
  m('J09', 'a walk that does not run', JS, 'only journeys whose whole list is launch are walked', [
    'new Set(journeys.filter(isLaunch).map((j) => j.id))',
    "new Set(journeys.filter((j) => isLaunch(j) && j.steps?.every((s) => s.status === 'proven')).map((j) => j.id))",
  ]),
  // ---- which tests run
  m('X01', 'a test that does not run', TT, 'test files marked first are in no shard', [
    '  for (const f of firstOnly) {',
    '  for (const f of firstOnly.slice(1)) {',
  ]),
  m(
    'X02',
    'a test that does not run',
    TT,
    'cancelled tests count as passed',
    ['if (counts && (counts.fail || counts.cancelled)) return', 'if (counts && counts.fail) return'],
    ['if (r.status !== 0) return `exit ${r.status ?? r.signal}`;', 'if (r.status !== 0 && !counts) return `exit ${r.status ?? r.signal}`;'],
  ),
  m('X03', 'a test that does not run', TT, 'a file stopped at its limit passes', [
    '  if (r.timedOut) return `stopped after',
    '  if (r.timedOut) return null;\n  if (r.timedOut) return `stopped after',
  ]),
  m('X04', 'a test that does not run', TT, 'files that were never started pass', [
    "  if (r.notRun) return 'not run: the whole run reached its limit first';\n",
    '  if (r.notRun) return null;\n',
  ]),
  m('X05', 'a test that does not run', TT, 'a file that printed no result passes', ["  if (!counts) return 'no TAP summary';\n", '']),
  m(
    'X06',
    'a test that does not run',
    TT,
    'the last shard is left out by a shard number that is off',
    ['if (!m || index < 1 || index > total) throw', 'if (!m || index < 0 || index > total + 1) throw'],
    ['const pick = new Set(buckets[index - 1].files);', 'const pick = new Set(buckets[index - 1]?.files ?? []);'],
  ),
  m('X07', 'a test that does not run', TT, 'files marked alone fall out of the shards', [
    '  aloneOnly.forEach((f, k) => {\n    const b = buckets[total - 1 - (k % total)];',
    '  aloneOnly.slice(0, total).forEach((f, k) => {\n    const b = buckets[total - 1 - (k % total)];',
  ]),
  m('X08', 'a test that does not run', TT, 'a file that crashed is only judged by its count', [
    '  if (r.status !== 0) return `exit ${r.status ?? r.signal}`;\n',
    '',
  ]),
  // ---- the verify tool (the beta starts through it)
  m('V01', 'unproven version', V, 'verify says ok while a service answers that is not ours', [
    'Boolean(plan) && notOurs.length === 0,',
    'Boolean(plan),',
  ]),
  m('V02', 'a walk that does not run', V, 'a flaky step counts as passed', [
    "t.status === 'expected' ? 'passed' : t.status === 'skipped'",
    "t.status === 'expected' || t.status === 'flaky' ? 'passed' : t.status === 'skipped'",
  ]),
  m('V03', 'a walk that does not run', V, 'an error of the whole run is left out', [
    '  for (const e of report?.errors ?? [])\n    out.push({',
    '  for (const e of [])\n    out.push({',
  ]),
  m('V04', 'a walk that does not run', V, 'a step without a walk is dropped without a word', [
    '  if (missing.length)\n    return {',
    '  if (missing.length === want.length)\n    return {',
  ]),
  m('V05', 'unproven version', V, 'a stack on an older build passes', ['&& !build.customer && stale.length === 0,', '&& !build.customer,']),
  m('V06', 'permissions', V, 'verify stop stops a stack it did not start', [
    "return launch?.startedByUs && launch.stack && launch.stack === stack ? 'stop' : 'not-ours';",
    "return 'stop';",
  ]),
  m('V07', 'unproven version', V, 'services that are down pass the health check', [
    '    rows.length > 0 && bad.length === 0,',
    '    rows.length > 0,',
  ]),
];
