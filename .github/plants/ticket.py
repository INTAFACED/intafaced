"""Small changes that the tests of protected money have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S = 'services/svc-protocol/'
APP = 'apps/customer/'
C = 'packages/contracts/'
DOOR, CLOSES = S + 'src/embedded-wallet/while-paused.ts', S + 'src/embedded-wallet/closes-a-trade.ts'
READS, TRADE = C + 'src/signed-close.ts', 'services/svc-trade/'
BLOCK = READS
SIGNS = (S, 'src/embedded-wallet/while-paused.test.ts')
WORDS = (C, 'src/signed-close.test.ts')
FROZEN = (TRADE, 'src/venue/close-while-frozen.test.ts src/venue/user-venue-door.signed-expiry.test.ts')
GROUPS = (SIGNS, WORDS, FROZEN)
P = [
    ('a ticket is enough to take back', DOOR, "if (!isOpen && !(", "if (!isOpen && isKeeper && !(", SIGNS),
    ('any exchange lends', CLOSES, "one?.venue !== LENDER || ", "one === null || ", SIGNS),
    ('any network', CLOSES, " || !BETA_TESTNET_CHAIN_IDS.has(one.chainId)", "", SIGNS),
    ('any number', CLOSES, "Math.abs(Number(one.nonce) - now) <= LANDS_WITHIN_MS && ", "", SIGNS),
    ('any number from before', CLOSES, "Math.abs(Number(one.nonce) - now)", "Number(one.nonce) - now", SIGNS),
    ('ends whenever it likes', CLOSES, "<= LANDS_WITHIN_MS && Number(one.expiresAfter) <= now + LANDS_WITHIN_MS", "<= LANDS_WITHIN_MS", SIGNS),
    ('any coin', READS, "asset: z.literal('USDC')", "asset: z.string()", WORDS),
    ('another act by that name', READS, "said?.kind !== 'repay' || !paid.success", "!paid.success", WORDS),
    ('our service gives it no end', TRADE + 'src/venue/user-venue-door.ts', "'update_leverage', 'repay']", "'update_leverage']", FROZEN),
]
def tests(of):
    where, files = of
    out = subprocess.run(f'npx vitest run {files}', shell=True, cwd=where, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    text = out.stdout + out.stderr
    return out.returncode, text
def build():
    subprocess.run('pnpm --filter @intafaced/contracts build', shell=True, check=True, capture_output=True)
n, of = int(os.environ['MACHINE']), int(os.environ['MACHINES'])
bad = 0
for group in GROUPS[n::of]:
    code, text = tests(group)
    print('AS IT IS', group[1][:40], 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
    if code: bad += 1; print(text[-6000:])
for i, (name, path, a, b, group) in enumerate(P):
    if i % of != n: continue
    was = open(path).read()
    assert was.count(a) == 1, (name, was.count(a))
    open(path, 'w').write(was.replace(a, b))
    if path == BLOCK: build()
    code, text = tests(group)
    fell = [l.strip()[:200] for l in text.splitlines() if l.strip().startswith('FAIL')]
    print('noticed' if code and fell else 'NOT NOTICED', '|', name, '|', fell[:3], flush=True)
    bad += not (code and fell)
    open(path, 'w').write(was)
    if path == BLOCK: build()
sys.exit(1 if bad else 0)
