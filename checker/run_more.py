import sys, subprocess, time, json, os, importlib.util

mode = sys.argv[1]
sp = importlib.util.spec_from_file_location('p', 'checker/plants_api.py'); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m)
A = {i: (f, a, b, w) for i, f, a, b, w in m.P}


def cargo(args):
    o = subprocess.run(f'cargo test -p svc-bank --locked --no-fail-fast {args} 2>&1', shell=True, capture_output=True, text=True).stdout
    if 'error: could not compile' in o or 'error[E' in o: return ['DOES NOT BUILD ' + ' '.join(l for l in o.splitlines() if l.startswith('error'))[:400]], 0
    n = sum(int(l.split(' passed')[0].split()[-1]) for l in o.splitlines() if l.startswith('test result:'))
    return sorted({l.split()[1] for l in o.splitlines() if l.startswith('test ') and l.rstrip().endswith('FAILED')}), n


def bank(ids, args, tag):
    print(tag, 'without a mistake', cargo(args), flush=True)
    for i in ids:
        f, a, b, w = A[i]; s = open(f).read()
        if s.count(a) != 1: print(f'{tag} {i} DOES NOT FIT {s.count(a)}', flush=True); continue
        open(f, 'w').write(s.replace(a, b)); got, n = cargo(args); open(f, 'w').write(s)
        print(f"{tag} {i} | {'caught' if got else 'NOT CAUGHT'} | {w} | {got[:5]}", flush=True)


if mode == 'banknew':  # the small test that comes back, on the cut
    f = 'crates/svc-bank/src/partner/mod.rs'; s = open(f).read()
    k = '    #[test]\n    fn a_card_step_is_one_partner_move_once_per_key_read_on_the_card_never_as_a_bank_move() {'
    assert s.count(k) == 1
    open(f, 'w').write(s.replace(k, open('checker/newtest.rs').read() + k))
    print(subprocess.run('cargo fmt -p svc-bank -- --check && echo FORMAT OK; cargo clippy -p svc-bank --locked --all-targets -- -D warnings 2>&1 | tail -4', shell=True, capture_output=True, text=True).stdout[-900:], flush=True)
    bank(['A05', 'A06', 'A07'], '--lib', 'NEWTEST')
if mode == 'bankold':  # the removed test file, on the code before the cut
    bank(['A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A13'], '--test it bank_api_db', 'OLDTEST')
if mode.startswith('C'):
    P = 'services/svc-campaigns/src/'
    PL = {
        'C1': ('routes/vouchers.ts', '            requireOpsMfa(ctx);\n            return vouchers.deactivate(', '            return vouchers.deactivate(', 'staff without the second factor switch a voucher off'),
        'C2': ('vouchers.ts', "if (!['generated', 'published', 'active', 'claimed', 'partially_used'].includes(v.state)) {", 'if (this.now().getTime() < 0) {', 'a voucher that is used up can be switched off'),
        'C3': ('vouchers.ts', "'campaign.voucher.deactivate'", "'campaign.voucher.other'", 'switching off leaves no audit line'),
        'C4': ('vouchers.ts', "      if (v.state === 'deactivated') {\n        throw", "      if (this.now().getTime() < 0) {\n        throw", 'a switched-off voucher still pays'),
        'C5': ('campaigns.ts', 'if (!entry || canonical(entry.tree) !== canonical(rule.tree)) {', 'if (!entry) {', 'a campaign carries a rule the library does not hold'),
        'C6': ('campaigns.ts', "if (rules.rule && !evaluateRule(rules.rule.tree, who).passes) return 'not_eligible';", '', 'a join does not ask the rule'),
        'C7': ('campaigns.ts', 'WHERE lower(name) = lower(${rule.name}) AND revision = ${rule.revision}`', 'WHERE lower(name) = lower(${rule.name}) ORDER BY revision DESC LIMIT 1`', 'the newest rule is read, not the one the campaign names'),
        'C8': ('wiring.ts', "          vouchers.expire().catch(caught('voucher expiry failed')),\n", '', 'the timer no longer expires vouchers'),
        'C9': ('vouchers.ts', "WHERE v.state IN ('claimed', 'partially_used', 'used') AND v.use_by <= ${this.now()}", "WHERE v.state IN ('claimed', 'partially_used', 'used')", 'vouchers expire before their time'),
        'C10': ('rules.ts', "return { passes: walk(tree, ''), failing };", "return { passes: walk(tree, '') || true, failing };", 'every rule passes'),
    }
    rep = os.path.abspath('checker-report.json')

    def run():
        if os.path.exists(rep): os.remove(rep)
        o = subprocess.run(f'pnpm exec vitest run --reporter=json --outputFile={rep}', shell=True, cwd='services/svc-campaigns', capture_output=True, text=True)
        try: r = json.load(open(rep))
        except Exception: return {'NO REPORT ' + (o.stdout + o.stderr)[-400:]}, 0
        bad = {x['name'].split('/svc-campaigns/')[-1] + ' > ' + k['fullName'] for x in r['testResults'] for k in x['assertionResults'] if k['status'] == 'failed'}
        return bad | {x['name'].split('/svc-campaigns/')[-1] + ' (file)' for x in r['testResults'] if x['status'] == 'failed' and not any(k['status'] == 'failed' for k in x['assertionResults'])}, r['numTotalTests']

    base, n = run(); print('CAMP base', n, sorted(base), flush=True)
    for i in mode.split(','):
        f, a, b, w = PL[i]; s = open(P + f).read()
        if s.count(a) != 1: print(f'CAMP {i} DOES NOT FIT {s.count(a)}', flush=True); continue
        open(P + f, 'w').write(s.replace(a, b)); got, n = run(); open(P + f, 'w').write(s); new = sorted(got - base)
        print(f"CAMP {i} | {'caught' if new else 'NOT CAUGHT'} | {w} | {n} tests, {len(new)} notice: {[x[:170] for x in new[:3]]}", flush=True)
