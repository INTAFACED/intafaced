import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSnippets, lookSecurityHeaders, renderSecurityHeaders, voiceSecurityHeaders } from './render-security-headers.mjs';

const customer = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (name) => readFileSync(join(customer, name), 'utf8');
const conf = read('nginx.conf').replace(/#.*$/gm, '');
const FULL = '/etc/nginx/snippets/security-headers.conf';
const API = '/etc/nginx/snippets/security-headers-api.conf';
const LOOK = '/etc/nginx/snippets/security-headers-look.conf';
const VOICE = '/etc/nginx/snippets/security-headers-voice.conf';

function locations(source) {
  const found = [];
  const start = /^\s*location\s+([^{]+?)\s*\{/gm;
  let match;
  while ((match = start.exec(source))) {
    let depth = 1,
      i = start.lastIndex;
    while (depth && i < source.length) {
      depth += source[i] === '{' ? 1 : source[i] === '}' ? -1 : 0;
      i++;
    }
    found.push({ match: match[1], body: source.slice(start.lastIndex, i - 1) });
  }
  return found;
}
const headers = (snippet) =>
  [...snippet.matchAll(/^add_header\s+(\S+)\s+"((?:[^"\\]|\\.)*)"\s+always;/gm)].map((m) => [m[1].toLowerCase(), m[2]]);

test('every nginx location that sets add_header includes a security-headers snippet', () => {
  const all = locations(conf);
  assert.ok(all.length >= 6, 'parsed the location blocks');
  assert.ok(conf.includes(`include ${FULL};`), 'server level include');
  for (const { match, body } of all) {
    if (!/\badd_header\b/.test(body)) continue;
    const expected = match.startsWith('^~ /api/') ? API : match === '^~ /voice/' ? VOICE : FULL;
    assert.ok(body.includes(`include ${expected};`), `location ${match} drops the security headers`);
  }
  const included = [...conf.matchAll(/include (\/etc\/nginx\/snippets\/[^;]+);/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(included)].sort(), [API, FULL, LOOK, VOICE].sort(), 'only the four shipped snippets are included');
});

// Keeps: the log of the public door says which part of the site was called, and nothing of the rest.
test('no server here keeps whole addresses in its log', () => {
  const servers = conf.split(/^server \{$/m).slice(1);
  assert.ok(servers.length >= 5, 'the servers are found');
  for (const server of servers) {
    const name = /server_name ([^;]+);/.exec(server)[1];
    assert.match(server, /^    access_log \S+ part_only;$/m, name);
    assert.match(server, /^    error_log \S+ alert;$/m, name);
  }
  assert.equal([...conf.matchAll(/\b(?:access|error)_log\b/g)].length, servers.length * 2, 'and nothing sets another');
  assert.doesNotMatch(/log_format part_only '([^']+)'/.exec(conf)[1], /\$(?:request|request_uri|uri|args|http_\w+|remote_addr)\b/);
  const caddy = read('../../tooling/host/Caddyfile').replace(/#.*$/gm, '');
  assert.match(caddy, /\blog \{\s+format filter \{\s+request delete\s+\}\s+\}/, 'nor does the door before it');
});

test('the app never answers under the name the signing page had', () => {
  const sign = conf.slice(conf.indexOf('server_name ~^sign\\.;'));
  assert.match(sign, /return 404;/);
  assert.doesNotMatch(sign, /\blocation\b|\broot\b|proxy_pass|try_files/);
});

test('/walk-away has its own headers, and no other name leads to the page', () => {
  const all = locations(conf);
  const page = all.find(({ match }) => match === '= /walk-away');
  assert.ok(page?.body.includes(`include ${LOOK};`), 'the page has its own headers');
  assert.match(page.body, /try_files \/walk-away\.html =404;/);
  assert.doesNotMatch(page.body, /proxy_pass|index\.html|\badd_header\b/);
  assert.equal(conf.split(LOOK).length, 2, 'no other location may talk to the exchange');
  for (const other of ['= /walk-away.html', '^~ /walk-away/'])
    assert.equal(all.find(({ match }) => match === other)?.body.trim(), 'return 404;', other);
  assert.ok(read('Dockerfile').includes(`COPY apps/customer/security-headers-look.conf ${LOOK}`), 'the image holds the snippet');
});

test('a link to pay by opens one page of its own, with the headers of the app and never the app', () => {
  const all = locations(conf);
  const page = all.find(({ match }) => match === '^~ /pay/');
  assert.match(page?.body ?? '', /try_files \/pay\.html =404;/);
  assert.match(page.body, /include \/etc\/nginx\/snippets\/security-headers\.conf;/);
  assert.match(page.body, /Cache-Control "no-store"/, 'its address opens what somebody is asked to pay');
  assert.doesNotMatch(page.body, /proxy_pass|index\.html/);
  assert.equal(all.find(({ match }) => match === '= /pay.html')?.body.trim(), 'return 404;');
});

test('/walk-away may reach the exchange at one address and nothing of ours, and no other policy names the exchange', () => {
  // the address itself is written in one file only (tooling/ci/boundary-scan.mjs, rule R-host)
  const [, host] = /const HOST = '([^']+)';/.exec(read('../../packages/account-reader/src/door.ts'));
  const look = lookSecurityHeaders();
  const policy = look['Content-Security-Policy'];
  const csp = cspOf(read('security-headers-look.conf').replace(/#.*$/gm, ''));
  assert.deepEqual(csp, {
    'default-src': ["'none'"],
    'script-src': ["'self'"],
    'worker-src': ["'none'"],
    'style-src': ["'self'"],
    'img-src': ["'self'", 'data:'],
    'font-src': ["'self'"],
    'connect-src': [`wss://${host}/ws`],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  });
  assert.equal(policy.match(/\w+:\/\//g).length, 1, 'one outside address');
  assert.doesNotMatch(policy, /unsafe-|\*|report-/);
  assert.equal(look['Referrer-Policy'], 'no-referrer');
  assert.equal(look['Cache-Control'], 'no-store');
  const [awake, ...rest] = look['Permissions-Policy'].split(', ');
  assert.equal(awake, 'screen-wake-lock=(self)');
  for (const one of rest) assert.match(one, /^[a-z-]+=\(\)$/);

  const others = readdirSync(customer).filter((name) => /^security-headers.*\.(?:conf|template)$/.test(name) && !name.includes('-look.'));
  assert.deepEqual(others.sort(), ['security-headers-api.conf', 'security-headers-voice.conf', 'security-headers.conf.template']);
  for (const name of others) assert.doesNotMatch(read(name), /hyperliquid/i, name);
  assert.doesNotMatch(renderSecurityHeaders(), /hyperliquid/i);
});

test('/voice/ keeps wasm-unsafe-eval isolated to the self-hosted worker and never opens external origins', () => {
  const all = locations(conf);
  const loc = all.find(({ match }) => match === '^~ /voice/');
  assert.ok(loc?.body.includes(`include ${VOICE};`), '/voice/ includes its own snippet');
  assert.match(loc.body, /try_files \$uri =404;/);
  assert.match(loc.body, /add_header Cache-Control "public, max-age=86400";/);
  assert.equal(conf.split(VOICE).length, 2, 'only /voice/ may include the voice snippet');
  assert.ok(read('Dockerfile').includes(`COPY apps/customer/security-headers-voice.conf ${VOICE}`), 'Dockerfile ships the snippet');

  const voice = voiceSecurityHeaders();
  const csp = cspOf(read('security-headers-voice.conf').replace(/#.*$/gm, ''));
  assert.deepEqual(csp, {
    'default-src': ["'none'"],
    'script-src': ["'self'", "'wasm-unsafe-eval'"],
    'worker-src': ["'none'"],
    'connect-src': ["'self'"],
    'frame-ancestors': ["'none'"],
    'base-uri': ["'none'"],
    'form-action': ["'none'"],
  });
  assert.doesNotMatch(voice['Content-Security-Policy'], /(?<!wasm-)unsafe-eval|unsafe-inline|https?:|wss?:|\*/);
  assert.equal(voice['Referrer-Policy'], 'no-referrer');
  assert.equal(voice['X-Content-Type-Options'], 'nosniff');
  assert.equal(voice['X-Frame-Options'], 'DENY');
  // Main app policy must remain completely free of wasm-unsafe-eval.
  assert.doesNotMatch(renderSecurityHeaders(), /wasm-unsafe-eval/);
});

test('every /api/ answer is no-store', () => {
  const api = locations(conf).filter(({ match }) => /\/api\//.test(match));
  assert.deepEqual(
    api.map(({ match }) => match),
    ['^~ /api/'],
  );
  assert.match(api[0].body, /proxy_hide_header Cache-Control;/);
  assert.match(api[0].body, /add_header Cache-Control "no-store" always;/);
  assert.doesNotMatch(conf, /badge\.svg/);
});

test('static brand, coin and manifest files cache while HTML and deployment stay no-store', () => {
  const byMatch = new Map(locations(conf).map((l) => [l.match, l.body]));
  assert.match(byMatch.get('^~ /assets/') ?? '', /add_header Cache-Control "public, max-age=31536000, immutable";/);
  assert.match(byMatch.get('^~ /coins/') ?? '', /add_header Cache-Control "public, max-age=86400";/);
  assert.match(byMatch.get('^~ /brand/') ?? '', /add_header Cache-Control "public, max-age=3600";/);
  assert.match(byMatch.get('= /manifest.webmanifest') ?? '', /add_header Cache-Control "public, max-age=3600";/);
  assert.match(byMatch.get('= /index.html') ?? '', /add_header Cache-Control "no-store" always;/);
  assert.match(byMatch.get('= /customer-deployment.json') ?? '', /add_header Cache-Control "no-store" always;/);
  assert.match(byMatch.get('/') ?? '', /add_header Cache-Control "no-store" always;/);
});

test('snippets carry every required header, with non-empty values', () => {
  const full = new Map(headers(renderSecurityHeaders()));
  assert.equal(full.get('strict-transport-security'), 'max-age=86400');
  assert.equal(full.get('x-content-type-options'), 'nosniff');
  assert.equal(full.get('x-frame-options'), 'DENY');
  assert.equal(full.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(full.get('cross-origin-opener-policy'), 'same-origin');
  for (const [name, value] of full) assert.ok(value.trim(), `${name} is not empty`);
  assert.doesNotMatch(full.get('strict-transport-security'), /preload|includeSubDomains/);

  const permissions = full.get('permissions-policy');
  for (const denied of ['geolocation=()', 'payment=()']) assert.ok(permissions.includes(denied), denied);
  for (const kept of ['camera=(self)', 'microphone=(self)', 'display-capture=(self)']) assert.ok(permissions.includes(kept), kept);
  assert.doesNotMatch(permissions, /publickey-credentials/);

  const csp = new Map(
    full
      .get('content-security-policy')
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .map(([name, ...sources]) => [name, sources]),
  );
  assert.deepEqual(csp.get('default-src'), ["'self'"]);
  assert.deepEqual(csp.get('script-src'), ["'self'"]);
  assert.deepEqual(csp.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(csp.get('base-uri'), ["'self'"]);
  assert.deepEqual(csp.get('form-action'), ["'self'"]);
  assert.deepEqual(csp.get('object-src'), ["'none'"]);
  assert.ok(csp.get('connect-src').includes("'self'"));
  assert.ok(csp.get('style-src').includes("'unsafe-inline'"));
  assert.ok(!JSON.stringify([...csp]).includes('unsafe-eval'));

  assert.deepEqual(headers(read('security-headers-api.conf')), [['strict-transport-security', 'max-age=86400']]);
});

test('the built index.html has no inline script, so script-src needs no hash or nonce', () => {
  let html;
  try {
    html = readFileSync(join(customer, 'dist/index.html'), 'utf8');
  } catch {
    return;
  }
  assert.deepEqual(
    [...html.matchAll(/<script\b([^>]*)>/g)].filter((m) => !/\bsrc="\/assets\//.test(m[1])).map((m) => m[0]),
    [],
  );
  assert.doesNotMatch(html, /\son[a-z]+="/i, 'no inline event handlers');
});

test('nginx accepts the config with the snippets in place', (t) => {
  const probe = spawnSync(process.env.NGINX_BINARY || 'nginx', ['-v'], { encoding: 'utf8' });
  if (probe.error) return t.skip('nginx is not installed');
  const temp = mkdtempSync(join(tmpdir(), 'intafaced-customer-headers-'));
  try {
    installSnippets(join(temp, 'snippets'), {
      CUSTOMER_STORAGE_ORIGIN: 'https://s3.example.com',
    });
    const source = conf
      .replaceAll('/etc/nginx/snippets/', `${join(temp, 'snippets')}/`)
      .replace('/etc/nginx/countries/*.conf', fileURLToPath(new URL('../caller-country.conf', import.meta.url)))
      .replace('/usr/share/nginx/html', temp)
      .replaceAll('/var/log/nginx/', `${temp}/`)
      .replaceAll('svc-edge:4000', '127.0.0.1:1')
      .replaceAll('svc-ws:4014', '127.0.0.1:1')
      .replaceAll('listen 80;', 'listen 127.0.0.1:18080;')
      .replaceAll('listen [::]:80;', 'listen 127.0.0.1:18081;');
    const config = join(temp, 'nginx.conf');
    writeFileSync(
      config,
      `daemon off;\npid ${temp}/nginx.pid;\nerror_log ${temp}/error.log;\nevents {}\nhttp { access_log off;\n${source}\n}`,
    );
    const syntax = spawnSync(process.env.NGINX_BINARY || 'nginx', ['-t', '-p', temp, '-c', config], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

const cspOf = (rendered) =>
  Object.fromEntries(
    rendered
      .match(/Content-Security-Policy "([^"]+)"/)[1]
      .split(';')
      .map((part) => part.trim().split(/\s+/))
      .map(([name, ...sources]) => [name, sources]),
  );

const WALLET_PROVIDER_API = 'https://api.turnkey.com';

test('unset deploy variables give the tight default: only the wallet provider as external connect origin, no media origin, no bare wss:', () => {
  const csp = cspOf(renderSecurityHeaders());
  assert.deepEqual(csp['connect-src'], ["'self'", WALLET_PROVIDER_API]);
  assert.deepEqual(csp['media-src'], ["'self'", 'blob:']);
});

test('deploy variables name the storage and media origins exactly, never a wildcard scheme', () => {
  const csp = cspOf(
    renderSecurityHeaders({
      CUSTOMER_STORAGE_ORIGIN: 'https://s3.eu-west-1.amazonaws.com',
      CUSTOMER_MEDIA_ORIGINS: 'https://a.example.com https://*.cdn.example.com',
    }),
  );
  assert.deepEqual(csp['connect-src'], ["'self'", WALLET_PROVIDER_API]);
  assert.deepEqual(csp['media-src'], [
    "'self'",
    'blob:',
    'https://s3.eu-west-1.amazonaws.com',
    'https://a.example.com',
    'https://*.cdn.example.com',
  ]);
  for (const sources of Object.values(csp)) assert.ok(!sources.some((source) => /^(wss?|https?):$/.test(source)), 'no bare scheme source');
});

test('the sandbox API origin is added to connect-src exactly, https only (J-developer-15 #7)', () => {
  const csp = cspOf(renderSecurityHeaders({ CUSTOMER_SANDBOX_API_ORIGIN: 'https://sandbox-api.example.com' }));
  assert.deepEqual(csp['connect-src'], ["'self'", 'https://sandbox-api.example.com', WALLET_PROVIDER_API]);
  for (const bad of [
    'http://sandbox-api.example.com',
    'https://*.example.com',
    'https://a.example.com https://b.example.com',
    'https://a.example.com;',
  ]) {
    assert.throws(() => renderSecurityHeaders({ CUSTOMER_SANDBOX_API_ORIGIN: bad }), /CUSTOMER_SANDBOX_API_ORIGIN/, bad);
  }
});

// Catches: a shipped site whose page can't read the trader's own account at the exchange, so nobody sees their positions there.
test('the exchange named for the page is reached by https and by its stream, and nothing else of it is', () => {
  const csp = cspOf(renderSecurityHeaders({ CUSTOMER_EXCHANGE_ORIGIN: 'https://exchange.example.com' }));
  assert.deepEqual(csp['connect-src'], ["'self'", 'https://exchange.example.com', 'wss://exchange.example.com', WALLET_PROVIDER_API]);
  for (const bad of [
    'http://exchange.example.com',
    'https://*.example.com',
    'https://a.example.com https://b.example.com',
    'https://a.example.com;',
  ])
    assert.throws(() => renderSecurityHeaders({ CUSTOMER_EXCHANGE_ORIGIN: bad }), /CUSTOMER_EXCHANGE_ORIGIN/, bad);
});

test('an invalid origin stops rendering instead of widening the policy', () => {
  for (const env of [
    { CUSTOMER_STORAGE_ORIGIN: "https://x.example.com; script-src 'unsafe-inline'" },
    { CUSTOMER_STORAGE_ORIGIN: 'http://insecure.example.com' },
    { CUSTOMER_MEDIA_ORIGINS: 'https://' },
    { CUSTOMER_MEDIA_ORIGINS: '*' },
    { CUSTOMER_SANDBOX_API_ORIGIN: 'https://api.example.com\nevil.example; worker-src *; report-uri /r' },
    { CUSTOMER_SANDBOX_API_ORIGIN: 'https://api.example.com\n' },
    { CUSTOMER_STORAGE_ORIGIN: 'https://s3.example.com\nx; worker-src *' },
    { CUSTOMER_MEDIA_ORIGINS: 'https://a.example.com\nhttps://b.example.com;x' },
  ]) {
    assert.throws(() => renderSecurityHeaders(env), /customer csp/, JSON.stringify(env));
  }
});

test('the template substitutes only its two CUSTOMER_CSP_ placeholders, so nginx $variables stay untouched', () => {
  const template = read('security-headers.conf.template').replace(/#.*$/gm, '');
  assert.deepEqual([...new Set([...template.matchAll(/\$\{?([A-Za-z_]+)/g)].map((m) => m[1]))].sort(), [
    'CUSTOMER_CSP_CONNECT_SRC',
    'CUSTOMER_CSP_MEDIA_SRC',
  ]);
  assert.doesNotMatch(renderSecurityHeaders(), /\$\{/);
  const dockerfile = read('Dockerfile');
  assert.match(dockerfile, /NGINX_ENVSUBST_FILTER=\^CUSTOMER_CSP_/);
  assert.match(dockerfile, /NGINX_ENVSUBST_OUTPUT_DIR=\/etc\/nginx\/snippets/);
});

test('securityHeaders gives a non-nginx server the same headers, word for word', async () => {
  const { securityHeaders } = await import('./render-security-headers.mjs');
  const fromNginx = Object.fromEntries(headers(renderSecurityHeaders({})).map(([k, v]) => [k, v]));
  const local = Object.fromEntries(Object.entries(securityHeaders()).map(([k, v]) => [k.toLowerCase(), v]));
  assert.deepEqual(local, fromNginx, 'with no origins it equals the container render');
  const withMedia = securityHeaders({ mediaSrc: "'self' blob: http://127.0.0.1:3240", reportUri: '/__csp-report' });
  const csp = withMedia['Content-Security-Policy'];
  assert.match(csp, /media-src 'self' blob: http:\/\/127\.0\.0\.1:3240;/);
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /; report-uri \/__csp-report$/);
  for (const bad of ["'self'; script-src *", "'self' 'unsafe-eval'", '*', 'https://*.example.com', "'self'  blob:"])
    assert.throws(() => securityHeaders({ connectSrc: bad }), /cannot hold/, bad);
  assert.doesNotThrow(() => securityHeaders({ connectSrc: "'self' wss://lk.example.com https://s3.example.com:9000" }));
  assert.throws(() => securityHeaders({ reportUri: 'https://evil.test/r' }), /same-origin path/);
});

test('apiSecurityHeaders is the /api/ snippet', async () => {
  const { apiSecurityHeaders } = await import('./render-security-headers.mjs');
  const api = Object.entries(apiSecurityHeaders()).map(([k, v]) => [k.toLowerCase(), v]);
  assert.deepEqual(api, headers(read('security-headers-api.conf')));
});
