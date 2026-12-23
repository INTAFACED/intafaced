import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installSnippets, lookSecurityHeaders, renderSecurityHeaders, signingSecurityHeaders } from './render-security-headers.mjs';

const customer = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (name) => readFileSync(join(customer, name), 'utf8');
const conf = read('nginx.conf').replace(/#.*$/gm, '');
const FULL = '/etc/nginx/snippets/security-headers.conf';
const API = '/etc/nginx/snippets/security-headers-api.conf';
const SIGN = '/etc/nginx/snippets/security-headers-sign.conf';
const LOOK = '/etc/nginx/snippets/security-headers-look.conf';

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
    assert.ok(body.includes(`include ${match.startsWith('^~ /api/') ? API : FULL};`), `location ${match} drops the security headers`);
  }
  const included = [...conf.matchAll(/include (\/etc\/nginx\/snippets\/[^;]+);/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(included)].sort(), [API, FULL, SIGN, LOOK].sort(), 'only the four shipped snippets are included');
});

test('the signing host serves the signing page alone, and the page can send nothing', () => {
  const sign = conf.slice(conf.indexOf('server_name ~^sign\\.;'));
  assert.ok(sign.includes(`include ${SIGN};`), 'the signing host has its own headers');
  assert.doesNotMatch(sign, /proxy_pass|index\.html|\badd_header\b/);
  assert.match(conf.slice(0, conf.indexOf('server_name ~^sign')), /location = \/sign\.html \{ return 404; \}/);
  const csp = signingSecurityHeaders()['Content-Security-Policy'];
  for (const part of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "frame-ancestors 'none'"])
    assert.ok(csp.includes(part), part);
  assert.doesNotMatch(csp, /https?:|unsafe-eval|\*/);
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
  assert.deepEqual(others.sort(), ['security-headers-api.conf', 'security-headers-sign.conf', 'security-headers.conf.template']);
  for (const name of others) assert.doesNotMatch(read(name), /hyperliquid/i, name);
  assert.doesNotMatch(renderSecurityHeaders(), /hyperliquid/i);
});

test('the status badge alone keeps its own cache life; every other /api/ answer is no-store', () => {
  const api = locations(conf).filter(({ match }) => /\/api\//.test(match));
  assert.deepEqual(
    api.map(({ match }) => match),
    ['^~ /api/'],
  );
  assert.match(api[0].body, /proxy_hide_header Cache-Control;/);
  assert.match(api[0].body, /add_header Cache-Control \$api_cache_control always;/);
  assert.match(conf, /map "\$uri\|\$upstream_http_cache_control" \$api_cache_control \{[^}]*default "no-store";/);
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
      CUSTOMER_LIVEKIT_ORIGIN: 'wss://lk.example.com',
      CUSTOMER_STORAGE_ORIGIN: 'https://s3.example.com',
    });
    const source = conf
      .replaceAll('/etc/nginx/snippets/', `${join(temp, 'snippets')}/`)
      .replace('/usr/share/nginx/html', temp)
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

test('deploy variables name the LiveKit and storage origins exactly, never a wildcard scheme', () => {
  const csp = cspOf(
    renderSecurityHeaders({
      CUSTOMER_LIVEKIT_ORIGIN: 'wss://lk.example.com',
      CUSTOMER_STORAGE_ORIGIN: 'https://s3.eu-west-1.amazonaws.com',
      CUSTOMER_MEDIA_ORIGINS: 'https://a.example.com https://*.cdn.example.com',
    }),
  );
  assert.deepEqual(csp['connect-src'], ["'self'", 'wss://lk.example.com', 'https://lk.example.com', WALLET_PROVIDER_API]);
  assert.deepEqual(csp['media-src'], [
    "'self'",
    'blob:',
    'https://s3.eu-west-1.amazonaws.com',
    'https://a.example.com',
    'https://*.cdn.example.com',
  ]);
  for (const sources of Object.values(csp)) assert.ok(!sources.some((source) => /^(wss?|https?):$/.test(source)), 'no bare scheme source');
  assert.deepEqual(cspOf(renderSecurityHeaders({ CUSTOMER_LIVEKIT_ORIGIN: 'lk.example.com:7443' }))['connect-src'], [
    "'self'",
    'wss://lk.example.com:7443',
    'https://lk.example.com:7443',
    WALLET_PROVIDER_API,
  ]);
  assert.deepEqual(cspOf(renderSecurityHeaders({ CUSTOMER_LIVEKIT_ORIGIN: 'ws://localhost:7880' }))['connect-src'], [
    "'self'",
    'ws://localhost:7880',
    'http://localhost:7880',
    WALLET_PROVIDER_API,
  ]);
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

test('an invalid origin stops rendering instead of widening the policy', () => {
  for (const env of [
    { CUSTOMER_STORAGE_ORIGIN: "https://x.example.com; script-src 'unsafe-inline'" },
    { CUSTOMER_STORAGE_ORIGIN: 'http://insecure.example.com' },
    { CUSTOMER_MEDIA_ORIGINS: 'https://' },
    { CUSTOMER_MEDIA_ORIGINS: '*' },
    { CUSTOMER_LIVEKIT_ORIGIN: 'wss://lk.example.com/path' },
    { CUSTOMER_LIVEKIT_ORIGIN: 'ftp://lk.example.com' },
    { CUSTOMER_LIVEKIT_ORIGIN: 'wss:' },
    { CUSTOMER_LIVEKIT_ORIGIN: 'lk.example.com\nevil.example; worker-src *; report-uri /r' },
    { CUSTOMER_LIVEKIT_ORIGIN: 'lk.example.com\n' },
    { CUSTOMER_LIVEKIT_ORIGIN: 'wss://lk.example.com extra.example.com' },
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
