"""doors.py <ref without the cut> <ref with it>: every door a cut took away, and who still calls it."""
import io, re, subprocess, sys, tarfile, collections
A, B = sys.argv[1:3]
DIRS = ['apps', 'services', 'packages', 'crates', 'tooling', 'docs/roadmap']
def tree(ref):
    raw = subprocess.run(['git', 'archive', ref, *DIRS], capture_output=True, check=True).stdout
    out = {}
    for m in tarfile.open(fileobj=io.BytesIO(raw)):
        if m.isfile() and re.search(r'\.(ts|tsx|mjs|js|cjs|rs|json|sql|toml|sh|yml)$', m.name) and m.size < 3_000_000:
            out[m.name] = True
    t = tarfile.open(fileobj=io.BytesIO(raw))
    return {m.name: t.extractfile(m).read().decode('utf8', 'replace') for m in t if m.isfile() and m.name in out}
TEST = re.compile(r'\.(test|spec|pg\.test|property\.test|mutation)\.|/tests?/|/testing/|__tests__|test-harness|golden')
a, b = tree(A), tree(B)
print(f'{len(a)} files without the cut, {len(b)} with it')
REC = re.compile(r"export const ([A-Z][A-Z0-9_]*)\s*=\s*defineProcedure\(\{(.*?)\n\}\)", re.S)
def field(body, k):
    m = re.search(r"^\s+%s:\s*['\"]([^'\"]+)['\"]" % k, body, re.M)
    return m.group(1) if m else None
def records(t):
    out = {}
    for f, s in t.items():
        if not f.startswith('packages/') or 'defineProcedure(' not in s or TEST.search(f): continue
        for m in REC.finditer(s): out[m.group(1)] = dict(name=field(m.group(2), 'name'), path=field(m.group(2), 'path'), service=field(m.group(2), 'service'), file=f)
    return out
def words(t, keep):
    idx = collections.defaultdict(set)
    for f, s in t.items():
        if not keep(f): continue
        for w in set(re.findall(r'\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b', s)): idx[w].add(f)
    return idx
def names(t, keep):
    idx = collections.defaultdict(set)
    for f, s in t.items():
        if not keep(f): continue
        for w in set(re.findall(r'\b[a-zA-Z][\w-]*(?:\.[a-zA-Z]\w*)+\b', s)): idx[w].add(f)
    return idx
ra, rb = records(a), records(b)
srv = lambda f: f.startswith(('services/', 'crates/')) and not TEST.search(f)
wa, wb = words(a, srv), words(b, srv)
crate = lambda f: f.startswith('crates/') and not TEST.search(f)
na, nb = names(a, crate), names(b, crate)
def served(r, c, w, n):
    if c not in r: return False
    v = r[c]
    own = v['service'] or ''
    return any(own.replace('svc-', '') in f or True for f in w.get(c, ())) or bool(n.get(v['name'] or '')) or bool(n.get(v['path'] or ''))
A_served = {c for c in ra if served(ra, c, wa, na)}
gone = sorted(c for c in ra if c not in rb or (c in A_served and not served(rb, c, wb, nb)))
print(f'records: {len(ra)} without, {len(rb)} with; served {len(A_served)}; gone {len(gone)}; new {len([c for c in rb if c not in ra])}')
allw = words(b, lambda f: not f.startswith('packages/contracts/src/procedure-registry'))
paths = collections.defaultdict(set)
for f, s in b.items():
    for m in re.finditer(r"trpc/([A-Za-z][\w.,-]*)", s):
        for p in m.group(1).split(','): paths[p.rstrip('.')].add(f)
quoted = collections.defaultdict(set)
for f, s in b.items():
    for m in re.finditer(r"['\"`]([a-zA-Z][\w-]*(?:\.[a-zA-Z]\w*)+)['\"`]", s): quoted[m.group(1)].add(f)
hits = 0
for c in gone:
    v = ra[c]
    users = {f for f in allw.get(c, ()) if f != v['file']} | paths.get(v['path'], set()) | quoted.get(v['name'], set())
    users = {f for f in users if not f.startswith('docs/')}
    if users:
        hits += 1
        kind = 'STILL CALLED' if any(not TEST.search(f) for f in users) else 'named in tests'
        print(f"  {kind}: {v['name']} ({v['service']}) by {sorted(users)[:6]}")
by = collections.Counter((ra[c]['service'] or ra[c]['file']) for c in gone)
print('gone by service:', dict(by)); print(f'gone and still named somewhere: {hits}')
# plain routes
ROUTE = re.compile(r"\.(get|post|put|patch|delete|all)\(\s*['\"`](/[^'\"`]*)['\"`]|\b(?:path|url|route):\s*['\"`](/[^'\"`]*)['\"`]|[\"'](GET|POST|PUT|PATCH|DELETE) (/[^'\"\s]*)|\(\s*Method::(GET|POST|PUT|PATCH|DELETE),\s*\"(/[^\"]*)|\"(GET|POST|PUT|PATCH|DELETE)\",\s*\"(/[^\"]*)")
def routes(t):
    out = collections.defaultdict(set)
    for f, s in t.items():
        if not srv(f): continue
        for m in ROUTE.finditer(s):
            g = m.groups(); p = g[1] or g[2] or g[4] or g[6] or g[8]
            out[p].add(f)
    return out
xa, xb = routes(a), routes(b)
lost = sorted(p for p in xa if p not in xb)
print(f'plain routes: {len(xa)} without, {len(xb)} with; gone {len(lost)}')
for p in lost:
    stem = re.split(r'[:{$*?]', p)[0].rstrip('/')
    users = [f for f, s in b.items() if len(stem) > 4 and re.search(re.escape(stem) + r"(?![\w-])", s)]
    print(f"  {p} was in {sorted(xa[p])[:2]}{'; STILL NAMED in ' + str(sorted(users)[:6]) if users else ''}")
# events
EV = re.compile(r"export const (\w+)\s*=\s*defineEvent\(\s*'([^']+)',\s*'([^']+)',\s*'([^']+)'")
def events(t): return {m.group(1): '.'.join(m.groups()[1:]) for m in EV.finditer(t.get('packages/events/src/catalog.ts', ''))}
def uses(t, evs):
    pub, sub = collections.defaultdict(set), collections.defaultdict(set)
    for f, s in t.items():
        if not srv(f) and not f.startswith('packages/'): continue
        if f.endswith('events/src/catalog.ts') or TEST.search(f): continue
        for w in set(re.findall(r'\b[a-z]\w+\b', s)) & evs.keys() | {e for e, subj in evs.items() if subj in s}:
            (sub if re.search(r'(subscribe|consume|on[A-Z]\w*|handlers?|durable)', s) else pub)[w].add(f)
            pub[w].add(f)
    return pub
ea, eb = events(a), events(b)
ua, ub = uses(a, ea), uses(b, {**ea, **eb})
print(f'events: {len(ea)} without, {len(eb)} with; gone {sorted(set(ea) - set(eb))}')
for e in ea:
    if ua[e] != ub[e]:
        left = ub[e]
        print(f"  {e} ({ea[e]}): no longer in {sorted(ua[e] - left)[:5]}; still in {sorted(left)[:6]}")
# data
diff = subprocess.run(['git', 'diff', '--name-status', '-M', A, B], capture_output=True, text=True).stdout.splitlines()
data = [l for l in diff if re.search(r'migrations?/|\.sql$', l)]
print(f'data files touched: {len(data)}'); print('\n'.join('  ' + l for l in data[:60]))
adds = subprocess.run(['git', 'diff', '-U0', A, B, '--', 'services', 'crates', 'packages', 'tooling'], capture_output=True, text=True, errors='replace').stdout
for l in adds.splitlines():
    if l.startswith('+') and re.search(r'\b(DROP|TRUNCATE)\s+(TABLE|SCHEMA|COLUMN|INDEX|VIEW|TYPE)|DELETE FROM', l, re.I): print('  ADDED', l[:200])
print('files deleted outside tests:', len([l for l in diff if l.startswith('D') and not TEST.search(l)]))
