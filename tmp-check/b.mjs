const X = 'tooling/scripts/';
const HM = X + 'local-test-home.mjs';
const CE = X + 'local-test-compose-env.mjs';
const MP = X + 'local-test-merchant-pricing.mjs';
const FP = X + 'local-test-merchant-fee-parts.mjs';
const ST = X + 'local-test-state.mjs';
const CH = X + 'local-test-chain.mjs';
const FA = X + 'local-test-facts.mjs';
const TS = X + 'local-tester-seed.mjs';
const TA = X + 'local-tester-adapters.mjs';
const TI = X + 'local-tester-identity.mjs';
const OW = X + 'owner-settings.mjs';
const OP = X + 'seed-options-test-listing.mjs';
const SR = X + 'stack-rule.mjs';
const JM = X + 'journey-market-past.mjs';
const TC = X + 'tsc.mjs';
const PF = X + 'local-stack-profile.mjs';
const LJ = X + 'local-jobs.mjs';
const BS = X + 'build-scope.mjs';
const GR = X + 'github-refusal.mjs';
const FC = X + 'journey-file-contexts.mjs';
const TD = X + 'temp-dir.test-util.mjs';
const WP = X + 'local-test-wallet-provider.mjs';
const RR = X + 'rust-test-roots.mjs';
const APP = 'apps/customer/tests/real-app/';
const NV = APP + 'navigation.mjs';
const PS = APP + 'partner-start.mjs';
const SV = APP + 'services.mjs';
const SK = APP + 'stack.mjs';
const ES = 'tooling/infra/ensure-streams.mjs';
const PT = 'tooling/infra/probe-targets.mjs';
const RE = 'tooling/infra/rehearsal-env.mjs';
const JP = 'tooling/ci/journey-pick.mjs';
const DE = 'tooling/lint/oxlint-plugin-garden/deep-entry-rule.js';
const m = (id, hurt, file, what, ...edits) => ({ id, hurt, file, what, edits });
export default [
  // ---- the beta's Home: TEST money through the partner, never our ledger
  m('B01', 'custody', HM, 'a TEST payment that our own ledger posted is taken for a partner move', [
    'if (paid.ledgerTxId !== null || !paid.partnerMove) {',
    'if (!paid.partnerMove) {',
  ]),
  m('B02', 'custody', HM, "the founder's partner money is switched to our custody", ["{ custody: 'off' }", "{ custody: 'on' }"]),
  m('B03', 'money', HM, 'a new transfer id each run, so the TEST payment is sent again every time', [
    "const HOME_TRANSFER_ID = 'local-test-home:transfer:v1';",
    'const HOME_TRANSFER_ID = `local-test-home:transfer:${Date.now()}`;',
  ]),
  m('B04', 'second factor', HM, 'the payment is sent again without the step-up approval', [
    '{ ...transfer, stepUpApprovalId }',
    '{ ...transfer }',
  ]),
  m('B05', 'second factor', HM, 'a step-up that offers no authenticator is let through', ['if (began.totp !== true) {', 'if (false) {']),
  m('B06', 'money', HM, 'the two fund ids are the same, so the second person is never paid', [
    "b: 'local-test-home:fund:b:v1'",
    "b: 'local-test-home:fund:a:v1'",
  ]),
  m('B07', 'honest numbers', HM, 'two payments in the inbox are reported as fine', [
    'if (rows.length !== 1) throw',
    'if (rows.length < 1) throw',
  ]),
  m('B08', 'second factor', HM, 'the step-up is asked for another amount than the payment', [
    '          amount: transfer.amount,\n        },',
    "          amount: '1',\n        },",
  ]),
  m('B09', 'permissions', HM, "the partner is funded with the other person's session", [
    'await partnerFunded(home, home.sender, HOME_FUND_IDS.b',
    'await partnerFunded(home, home.founder, HOME_FUND_IDS.b',
  ]),
  // ---- the settings of a compose tester stack
  m('B10', 'secret', CE, 'a service secret shorter than 32 characters is accepted', ['|| value.length < 32)', '|| value.length < 1)']),
  m('B11', 'secret', CE, 'a missing service secret is written as nothing', [
    "if (typeof value !== 'string' || value.length < 32) throw",
    "if (typeof value === 'string' && value.length < 32) throw",
  ]),
  m('B12', 'secret', CE, 'one variable that two services run with differently keeps the last value silently', [
    '        conflicts.push(`${variable}: ${from[variable]} and ${name} run with different values`);\n        continue;',
    '        values[variable] = String(value);\n        continue;',
  ]),
  m('B13', 'service without its key', CE, 'a value compose requires and the stack lacks is not named', [
    'if (/:?\\?/.test(String(raw))) unfilled.add(variable);\n        continue;',
    'continue;',
  ]),
  m('B14', 'custody', CE, 'the marker says custody off when the ledger names nothing', [
    "?.environment?.LEDGER_CUSTODY_LAYER ?? 'on'",
    "?.environment?.LEDGER_CUSTODY_LAYER ?? 'off'",
  ]),
  m('B15', 'custody', CE, 'a custody switch with a typo is accepted', [
    "if (custodyLayer !== 'on' && custodyLayer !== 'off') throw",
    'if (!custodyLayer) throw',
  ]),
  m('B16', 'exposure', CE, 'a port published to the whole network counts as a loopback port', [
    "find((p) => p.host_ip === '127.0.0.1' && p.published)",
    'find((p) => p.published)',
  ]),
  m('B17', 'data', CE, "another stack's marker is taken over", [
    "if (prior?.runtime !== 'compose' || !/^[0-9a-f]{32}$/.test(prior.stackId ?? ''))",
    'if (!prior)',
  ]),
  m('B18', 'secret', CE, 'the founder vault path of the host reaches a service that does not mount it', [
    'if (value.includes(state) && !mountsState) continue;',
    '',
  ]),
  m('B19', 'permissions', CE, 'the TEST age door reaches the tester services', [
    "const STACK_ONLY_KEYS = new Set(['TEST_AGE_DOOR']);",
    'const STACK_ONLY_KEYS = new Set([]);',
  ]),
  m('B20', 'secret', CE, 'a dollar sign in a secret is expanded by compose', [
    'if (!/[\\s#"\'$`\\\\]/.test(value)) return value;',
    'if (!/[\\s#"\'`\\\\]/.test(value)) return value;',
  ]),
  m('B21', 'secret', CE, 'a line break in a value writes a second setting', [
    'if (/[\\n\\r]/.test(value)) throw',
    'if (value === null) throw',
  ]),
  m('B22', 'service without its key', CE, 'a blank value in the example file counts as set', [
    "if (envValue(m[2]) === '') blank.add(m[1]);\n    else set.add(m[1]);",
    'set.add(m[1]);',
  ]),
  m('B23', 'service without its key', CE, 'the marker text itself is written as the value', ['[k, back.get(v) ?? v]', '[k, v]']),
  m('B24', 'service without its key', CE, 'a host-only address is given to a container', [
    "if (value === undefined || value === '' || hostOnly(value)) {",
    "if (value === undefined || value === '') {",
  ]),
  // ---- the fees a journey business gets
  m('B25', 'money', MP, 'a fee that differs is taken for the same fee', [
    "const same = rows.length === wanted.length && rows.map(ruleKey).sort().join('|') === wanted.map(ruleKey).sort().join('|');",
    'const same = rows.length === wanted.length;',
  ]),
  m('B26', 'money', MP, 'the percentage is left out of the comparison of two fees', [
    '[num(b.fromAmount), b.feeBps, b.flatFee',
    '[num(b.fromAmount), b.flatFee',
  ]),
  m('B27', 'money', MP, 'the version to replace is the first one, not the newest', [
    '(BigInt(r.version) > max ? BigInt(r.version) : max)',
    'max',
  ]),
  m('B28', 'money', MP, '1.0 and 1 are two different fees, so the fee is set again each run', [
    "  return `${BigInt(whole)}.${frac.replace(/0+$/, '')}`;",
    '  return `${whole}.${frac}`;',
  ]),
  m('B29', 'money', FP, 'the flat part of the TEST fee is ten times higher', ["flatFee: '0.5'", "flatFee: '5'"]),
  // ---- which stack a script may touch
  m('B30', 'data', ST, "a script runs against another checkout's stack", [
    'if (!ownBinary && (!record?.argv || args.length !== entry.length || !entry.every((value, i) => args[i] === value)))',
    'if (!record?.argv)',
  ]),
  m('B31', 'data', ST, 'a service on a port it does not own is accepted', [
    'if (!listeners.get(check.pid)?.has(`127.0.0.1:${check.port}`))',
    'if (!listeners.get(check.pid)?.size)',
  ]),
  m('B32', 'data', ST, 'a process that took over an old process number is taken for ours', [
    '    if (!processStartMatches(check.startedAt, actual, check.kernelStart)) refuse(`${check.name} process was replaced`);\n',
    '',
  ]),
  m('B33', 'data', ST, "another folder's database is taken for ours", [
    'if (pgDirectory !== pgdata || String(pgPort) !== String(marker.ports?.postgres))',
    'if (String(pgPort) !== String(marker.ports?.postgres))',
  ]),
  m('B34', 'data', ST, 'the database process is not checked against its folder', [
    ' &&\n    `${actual.command} `.includes(` -D ${pgdata} `)',
    '',
  ]),
  m('B35', 'custody', ST, 'a stack start with no word on custody starts with a typo accepted', [
    "  if (value !== 'on' && value !== 'off')\n    throw new Error(`LOCAL_STACK_CUSTODY_LAYER is",
    '  if (value.length > 99)\n    throw new Error(`LOCAL_STACK_CUSTODY_LAYER is',
  ]),
  m('B36', 'custody', ST, 'an unreadable custody record is read as on', [
    "if (value !== 'on' && value !== 'off') throw new Error(`refusing: svc-ledger's recorded",
    "if (value === '') throw new Error(`refusing: svc-ledger's recorded",
  ]),
  m('B37', 'data', ST, 'a compose database that is not the stack marked here is read', [
    'if (seen.stackId !== marker.stackId)',
    'if (seen.stackId === undefined)',
  ]),
  m('B38', 'data', ST, 'the compose read goes to any host', [
    "if (db.host !== '127.0.0.1' || String(db.port) !== String(marker.ports?.postgres) || !/^\\d+$/.test(String(db.port)))",
    'if (!/^\\d+$/.test(String(db.port)))',
  ]),
  m('B39', 'data', ST, 'a role name can carry a different address', [
    'if (!/^svc_[a-z0-9_]+$/.test(String(role)))',
    "if (!String(role).startsWith('svc_'))",
  ]),
  m('B40', 'sign-in code', ST, "another person's confirmation link is handed out", [
    'if (emailMatch[1].toLowerCase() !== want) continue;',
    'if (!emailMatch[1].toLowerCase().includes(want.slice(0, 4))) continue;',
  ]),
  m('B41', 'sign-in code', ST, 'an old confirmation link is handed out instead of the newest', [
    "let token = null;\n  for (const line of String(text ?? '').split('\\n')) {",
    "let token = null;\n  for (const line of String(text ?? '').split('\\n').reverse()) {",
  ]),
  m('B42', 'data', ST, 'a compose service that does not answer is accepted', [
    'for (const name of services) if (seen.health?.[name] !== 200) refuse(`${name} does not answer on its loopback port`);',
    '',
  ]),
  // ---- the TEST chain: what its relays send
  m('B43', 'money', CH, 'the relay sends any call to any contract', [
    "if (typeof call?.to !== 'string' || call.to.toLowerCase() !== record.feeRelay.toLowerCase())",
    "if (typeof call?.to !== 'string')",
  ]),
  m('B44', 'money', CH, "a refund's repeated request is paid twice", ['academyRefunds.set(call.key, sending);', '']),
  m('B45', 'money', CH, 'a pay-in key with other terms is paid again', [
    "if (prior && prior.terms !== terms) return answer(409, { error: 'payin.key_conflict: this key was sent with other terms' });",
    '',
  ]),
  m('B46', 'TEST money on a real network', CH, 'the Navigator signs for any network', [
    "if (call?.chainId !== TEST_CHAIN_ID) return answer(400, { error: 'navigator.wrong_chain: the TEST chain only' });",
    '',
  ]),
  m('B47', 'money', CH, 'a bridge pay-out is signed before the burn is final', [
    'if (head - BigInt(receipt.blockNumber) < BigInt(BRIDGE_CONFIRMATIONS))',
    'if (head < BigInt(receipt.blockNumber))',
  ]),
  m('B48', 'money', CH, 'an amount with too many decimals is cut instead of refused', ['if (!m || (m[2] ??', "if (!m || ('' ??"]),
  m('B49', 'custody', CH, 'the TEST chain runs with a wrong history setting', [
    'if (!Number.isInteger(n) || n < 1) throw',
    'if (Number.isNaN(n)) throw',
  ]),
  // ---- facts every script shares
  m('B50', 'data', FA, 'a relative state folder is accepted', [
    'if (!state.trim() || !path.isAbsolute(state)) throw',
    'if (!state.trim()) throw',
  ]),
  m('B51', 'data', FA, "a live stack's slot is taken from another checkout", ['  if (now.claim && now.live) return false;\n', '']),
  m('B52', 'data', FA, 'a script in a checkout without a stack acts on the stack in slot 0', [
    'if (!zero.claim || !zero.live || zero.claim.repo === CHECKOUT) return null;',
    'if (zero) return null;',
  ]),
  m('B53', 'data', FA, 'two slots share their ports', ['port + 1000 * slot', 'port + 1000 * Math.min(slot, 2)']),
  m('B54', 'secret', FA, 'the process record is written readable for everyone', [
    'fs.writeFileSync(tmp, JSON.stringify(records, null, 2), { mode: 0o600 });',
    'fs.writeFileSync(tmp, JSON.stringify(records, null, 2));',
  ]),
  m('B55', 'data', FA, "releasing a slot releases another checkout's", [
    'if (claim?.repo === CHECKOUT) fs.rmSync(slotFile(slot, home), { force: true });',
    'if (claim) fs.rmSync(slotFile(slot, home), { force: true });',
  ]),
  m('B56', 'sign-in', FA, 'the founder console device cookie is readable by a page script', [
    "    path: '/',\n    httpOnly: true,",
    "    path: '/',\n    httpOnly: false,",
  ]),
  m('B57', 'TEST money on a real network', FA, 'the TEST chain id is the real Base network', [
    'export const TEST_CHAIN_ID = 84532;',
    'export const TEST_CHAIN_ID = 8453;',
  ]),
  // ---- TEST seeds and adapters refuse a real build
  m('B58', 'TEST in production', TS, 'the tester seed runs on a production build', [
    "if (env.NODE_ENV === 'production')",
    "if (env.NODE_ENV === 'prod')",
  ]),
  m('B59', 'TEST in production', TS, 'the tester seed runs when the environment is not named', [
    "if (env.APP_ENV !== 'dev' && env.APP_ENV !== 'test') {",
    "if (env.APP_ENV === 'production') {",
  ]),
  m('B60', 'data', TS, 'a failed seed step is followed by the next one', [
    '      log(`seed: ${name} exited ${code}; the steps after it did not run`);\n      return code;',
    '      log(`seed: ${name} exited ${code}`);',
  ]),
  m('B61', 'data', TS, 'the seed writes to the default stack, not the one it was given', ['{ LOCAL_STACK_STATE: plan.state }', '{}']),
  m('B62', 'TEST in production', TA, 'the TEST adapters run on any build', [
    "if (env.APP_ENV !== 'dev' && env.APP_ENV !== 'test') {",
    "if (env.APP_ENV === 'production') {",
  ]),
  m('B63', 'second factor', TI, 'a changed founder pair is not given to the identity service', [
    'return sameEnv(next, pinned) ? null : next;',
    'return null;',
  ]),
  m('B64', 'permissions', TI, 'a half-written founder vault empties the founder pair', [
    '  } catch {\n    return null;\n  }\n  const next',
    '  } catch {\n    return {};\n  }\n  const next',
  ]),
  m('B65', 'TEST in production', OW, 'the TEST owner values load on a real build (one service)', [
    "export function profileEnvFor(service, appEnv = process.env.APP_ENV, profile = loadProfile()) {\n  if (appEnv !== 'dev' && appEnv !== 'test') {",
    "export function profileEnvFor(service, appEnv = process.env.APP_ENV, profile = loadProfile()) {\n  if (appEnv === 'production') {",
  ]),
  m('B66', 'TEST in production', OW, 'the TEST owner values are printed on a real build', [
    "function profileExports(profile, appEnv = process.env.APP_ENV) {\n  if (appEnv !== 'dev' && appEnv !== 'test') {",
    "function profileExports(profile, appEnv = process.env.APP_ENV) {\n  if (appEnv === 'production') {",
  ]),
  m('B67', 'TEST in production', OW, 'a profile without the TEST label loads', [
    "if (!/^TEST\\b/.test(label ?? '')) throw",
    'if (!label) throw',
  ]),
  m('B68', 'permissions', OW, "a service gets another service's owner values", [
    '.filter(([, v]) => v.service === service)',
    '.filter(([, v]) => v.service)',
  ]),
  m('B69', 'money', OP, 'a real listing is overwritten by the TEST option', [
    "WHERE trade.markets.kind = 'options' AND trade.markets.paper = true",
    "WHERE trade.markets.kind = 'options'",
  ]),
  m('B70', 'money', OP, 'a TEST option is listed as a real one', ["now(), true, '1'::numeric,", "now(), false, '1'::numeric,"]),
  m('B71', 'money', OP, 'an option expires a day early', ['((at.getUTCDay() + 2) % 7)', '((at.getUTCDay() + 3) % 7)']),
  m('B72', 'money', OP, 'an option is listed with an expiry in the past', [
    'if (at.getTime() >= earliest.getTime()) return at;',
    'return at;',
  ]),
  // ---- who may start a stack, and the beta's own slot
  m('B73', 'beta down', SR, "an agent's stack may take the beta's slot", [
    'if (env.LOCAL_STACK_SLOT !== undefined && !SHARED_SLOTS.includes(Number(env.LOCAL_STACK_SLOT)))',
    'if (env.LOCAL_STACK_SLOT === undefined)',
  ]),
  m('B74', 'beta down', SR, 'a stack starts with too little memory left', ['return avail < need', 'return avail < STACK_GIB / 2']),
  m('B75', 'beta down', SR, 'two queued starts both think it is their turn', [
    'return { ahead: ahead < 0 ? live.length : ahead,',
    'return { ahead: 0,',
  ]),
  // ---- walks that silently say less
  m('B76', 'walk', JM, 'a walk that reads a chart gets no history', [
    "return { history: reasons.length ? 'journeys' : 'none', reasons };",
    "return { history: 'none', reasons };",
  ]),
  m('B77', 'walk', JM, 'a helper the walk imports is not read', [
    'else if (target.startsWith(dir + sep) && /\\.m?js$/.test(target)) walk(target);',
    '',
  ]),
  m('B78', 'type check', TC, 'a failed type check says it passed', ['    const code = result.code;', '    const code = 0;']),
  m('B79', 'type check', TC, "yesterday's errors are remembered as solved", [
    'if (before?.semanticDiagnosticsPerFile?.some(Array.isArray)) forgetAnswers(plan.buildInfo, before);',
    '',
  ]),
  m('B80', 'type check', TC, 'a changed global type leaves other files unchecked', [
    'if (after && skippedDependents(before, after)) {',
    'if (after && false) {',
  ]),
  m('B81', 'type check', TC, 'a type check killed by a signal counts as passed', ['r(c ?? (sig ? 1 : 0))', 'r(c ?? 0)']),
  m('B82', 'type check', TC, 'CI uses the quick checker', [
    "env.CI || !existsSync(TSRS) ? 'tsc' : 'tsrs'",
    "!existsSync(TSRS) ? 'tsc' : 'tsrs'",
  ]),
  m('B83', 'type check', TC, 'an answer is saved for others after a check that failed', [
    'if (code === 0 && seed && existsSync(plan.buildInfo)) {',
    'if (seed && existsSync(plan.buildInfo)) {',
  ]),
  m('B84', 'beta down', PF, 'the launch desk starts without the bank', [
    "    'bank',\n    'ops',\n    'notify',",
    "    'ops',\n    'notify',",
  ]),
  m('B85', 'beta down', PF, 'a misspelled profile starts everything', [
    'if (!on) throw new Error(`LOCAL_STACK_PROFILE must be',
    'if (!on) return null;\n  if (!on) throw new Error(`LOCAL_STACK_PROFILE must be',
  ]),
  m('B86', 'beta down', PF, 'Edge still routes to a service that is off', [
    '.filter(([, service]) => profileOff(service, env))',
    '.filter(() => false)',
  ]),
  m('B87', 'machine load', LJ, 'a wrong job limit is ignored', ['if (!/^[1-9]\\d*$/u.test(raw))', 'if (raw === null)']),
  m('B88', 'beta down', BS, "the beta's build runs without its share", [
    "if (env[BUILD_SCOPE_SWITCH] !== 'low' || !env.XDG_RUNTIME_DIR) return [cmd, args];",
    'if (env) return [cmd, args];',
  ]),
  m('B89', 'GitHub block', GR, 'a refusal by GitHub is taken for an ordinary error', [
    'if (status === 403 || status === 429) return true;',
    'if (status === 429) return true;',
  ]),
  m('B90', 'GitHub block', GR, 'a rate limit in words is not recognised', [
    '\\bAPI rate limit (?:already )?exceeded\\b|\\bsecondary rate limit\\b',
    '\\bAPI limit\\b',
  ]),
  m('B91', 'walk', FC, "the last file's browser stays open into the next walk", [
    '.filter((context) => owners.get(context) !== file)',
    '.filter((context) => !owners.get(context))',
  ]),
  m('B92', 'walk', FC, 'a context that fails to close stops the next walk', [
    '        try {\n          await close(context);\n        } catch {}',
    '        await close(context);',
  ]),
  m('B93', 'disk', TD, 'temporary folders are left behind', [
    'for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 3 });',
    '',
  ]),
  // ---- the TEST wallet provider: its own signing door
  m('B94', 'sign-in', WP, 'the wallet provider signs for any website', ['|| !allowed.has(client.origin)) return', ') return']),
  m('B95', 'sign-in', WP, 'a used approval signs a second time', ['if (entry) challenges.delete(value);', '']),
  m('B96', 'second factor', WP, 'an approval without the person confirming is accepted', [
    'if ((flags & 0x01) === 0 || (flags & 0x04) === 0)',
    'if ((flags & 0x01) === 0)',
  ]),
  m('B97', 'money', WP, 'an approval for one payment signs another', [
    "    if (entry.hash !== payloadHash(action, payload)) return 'challenge_invalid';\n",
    '',
  ]),
  m('B98', 'secret', WP, 'the private key can be exported again and again', [
    '      if (w.exportedAt !== null) return spent(w);\n      w.exportedAt',
    '      w.exportedAt',
  ]),
  m('B99', 'TEST in production', WP, 'the TEST wallet provider runs on a real build', [
    "if (appEnv !== 'dev' && appEnv !== 'test')",
    "if (appEnv === 'production')",
  ]),
  m('B100', 'money', WP, 'the same transaction is sent twice', [
    '    if (done) return { status: 200, body: { hash: done, address: w.address, again: true } };\n',
    '',
  ]),
  m('B101', 'TEST money on a real network', WP, 'a transaction is signed for another network than the node', [
    "      if (Number(BigInt(await rpc('eth_chainId', []))) !== tx.chainId) return { status: 400, body: { error: 'wrong_chain' } };\n",
    '',
  ]),
  m('B102', 'sign-in', WP, 'an expired approval still signs', [' || entry.expiresAt <= now()) return', ') return']),
  m('B103', 'secret', WP, 'a wallet lookup answers with its private key', [
    "({ walletId: w.walletId, address: w.address, ownerRef: w.ownerRef, label: 'TEST' })",
    "({ walletId: w.walletId, address: w.address, ownerRef: w.ownerRef, privateKey: w.privateKey, label: 'TEST' })",
  ]),
  m('B104', 'money', RR, "a new Rust test file is never run: the root doesn't name it", [
    'found.sort(([a], [b])',
    'found.slice(1).sort(([a], [b])',
  ]),
  // ---- the walks' own helpers
  m('B105', 'walk', NV, 'an answer from before the navigation is taken for the new page', [
    'if (!(navigated && fresh(r) && (await match(r)))) return false;',
    'if (!(await match(r))) return false;',
  ]),
  m('B106', 'walk', NV, 'an error while reading is swallowed', ['if (!GONE.test(String(err?.message))) throw err;', '']),
  m('B107', 'walk', NV, 'a wait that failed is returned as an empty answer', ['for (const s of settled) if (s.error) throw s.error;', '']),
  m('B108', 'permissions', PS, "the partner start goes back in on another person's session", [
    'for (const start of starts.filter((s) => paidIn.has(s.who))) {\n    let token = start.token;',
    'for (const start of starts.filter((s) => paidIn.has(s.who))) {\n    let token = starts[0].token;',
  ]),
  m('B109', 'walk', PS, 'a start the partner refused is swallowed', [
    '    if (!res.ok) {\n      const text',
    '    if (false) {\n      const text',
  ]),
  m('B110', 'custody', SV, 'a healed stack loses its custody-off setting', [
    "out[k] === 'off' && !STACK_START_SETTINGS.has(k)) delete",
    "out[k] === 'off') delete",
  ]),
  m('B111', 'walk', SV, 'a stack that is down is called healthy', [
    'if (before.code === 0 && !names.length && !error) return [];',
    'if (!names.length) return [];',
  ]),
  m('B113', 'money', SK, 'a refused sell is reported as a success', [
    '|| res?.status !== 400) return res;',
    "|| res?.status !== 400) return res;\n  if (res.body?.intafacedCode === 'ledger.insufficient_funds') return { ...res, status: 200 };",
  ]),
  // ---- infrastructure
  m('B114', 'events lost', ES, 'a stream that could not be made is passed over', [
    'for (const m of modules) await ensure(jsm, m);',
    'for (const m of modules) await ensure(jsm, m).catch(() => {});',
  ]),
  m('B115', 'events lost', ES, 'a real refusal is retried forever', [
    'if (!TRANSIENT.has(String(err?.code)) || now() >= until) throw err;',
    'if (now() >= until + 1e12) throw err;',
  ]),
  m('B116', 'outage unseen', PT, 'a service whose check has no probe is left out silently', [
    "  throw new Error(`${service}: its healthcheck (${hc.test.join(' ')}) has no probe: translate it in tooling/infra/probe-targets.mjs`);",
    '  return null;',
  ]),
  m('B117', 'outage unseen', PT, 'an empty probe list is written', ['if (probes.length === 0) throw', 'if (probes === null) throw']),
  m('B118', 'outage unseen', PT, "the beta's own services are not probed", [
    "if (profiles.length && !profiles.includes('beta')) return null;",
    'if (profiles.length) return null;',
  ]),
  m('B119', 'secret', RE, 'a development password stays in the rehearsal', [
    "if (value.replace(/^[\"']/, '').startsWith('dev-only-')) {",
    "if (value.startsWith('dev-only-x')) {",
  ]),
  m('B120', 'secret', RE, 'the names to mask leave the private key out', ["  generated.push('EDGE_PRINCIPAL_PRIVATE_KEY');\n", '']),
  m('B121', 'second factor', RE, 'the rehearsal runs without the step-up for money out', [
    "  BANK_STEP_UP_MONEY_OUT: 'required',\n",
    "  BANK_STEP_UP_MONEY_OUT: 'off',\n",
  ]),
  m('B122', 'TEST money on a real network', RE, 'the rehearsal points at the real Base network', [
    "PROTOCOL_CHAIN_ID: '84532'",
    "PROTOCOL_CHAIN_ID: '8453'",
  ]),
  m('B123', 'secret', RE, 'a database password of one service is used for all', [
    '    env.set(name, random());\n    generated.push(name);\n    roles.push',
    "    env.set(name, 'svc');\n    generated.push(name);\n    roles.push",
  ]),
  m('B124', 'walk', JP, 'a changed walk is not run on its own pull request', [
    'return here.filter((name) => journeys.has(journeyOfFile(name)) || files?.includes(JOURNEY_DIR + name));',
    'return here.filter((name) => journeys.has(name));',
  ]),
  m('B125', 'walk', JP, 'a pull request whose files cannot be listed runs no walk', [
    '(whole ? flowsOf(files) : CRITICAL)',
    '(whole ? flowsOf(files) : [])',
  ]),
  // ---- lint rules that stay but lose a test
  m('B127', 'walk', DE, 'a walk may enter at any screen again', ['if (path && allowed().has(path)) return;', 'if (path) return;']),
  m('B128', 'walk', DE, 'the rule no longer reads the walks', [
    'const REAL_APP = /(?:^|\\/)apps\\/customer\\/tests\\/real-app\\/.+\\.mjs$/u;\nlet cached;',
    'const REAL_APP = /(?:^|\\/)apps\\/customer\\/real-app\\/.+\\.mjs$/u;\nlet cached;',
  ]),
];
