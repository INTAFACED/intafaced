import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const customer = dirname(dirname(fileURLToPath(import.meta.url)));

export function renderSecurityHeaders(env = {}) {
  const sourced = spawnSync(
    'sh',
    ['-c', '. "$1" && printf "%s\\n%s" "$CUSTOMER_CSP_MEDIA_SRC" "$CUSTOMER_CSP_CONNECT_SRC"', 'sh', join(customer, 'csp-origins.envsh')],
    { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } },
  );
  if (sourced.status !== 0) throw new Error(sourced.stderr.trim() || `csp-origins.envsh exited ${sourced.status}`);
  const [media, connect] = sourced.stdout.split('\n');
  const values = { CUSTOMER_CSP_MEDIA_SRC: media, CUSTOMER_CSP_CONNECT_SRC: connect };
  const rendered = readFileSync(join(customer, 'security-headers.conf.template'), 'utf8').replace(
    /\$\{(CUSTOMER_CSP_[A-Z_]+)\}/g,
    (_, name) => values[name] ?? `\${${name}}`,
  );
  return rendered;
}

export function installSnippets(directory, env = {}) {
  mkdirSync(directory, { recursive: true });
  const rendered = renderSecurityHeaders(env);
  writeFileSync(join(directory, 'security-headers.conf'), rendered);
  for (const name of ['security-headers-api.conf', 'security-headers-look.conf', 'security-headers-voice.conf'])
    copyFileSync(join(customer, name), join(directory, name));
  return rendered;
}

export function securityHeaders({ mediaSrc = "'self' blob:", connectSrc = "'self'", reportUri } = {}) {
  const values = { CUSTOMER_CSP_MEDIA_SRC: mediaSrc, CUSTOMER_CSP_CONNECT_SRC: connectSrc };
  const SOURCE = /^(?:'self'|blob:|(?:https?|wss?):\/\/[A-Za-z0-9.-]+(?::\d{1,5})?)$/;
  for (const [name, value] of Object.entries(values)) {
    const bad = value.split(' ').find((s) => !SOURCE.test(s));
    if (bad !== undefined) throw new Error(`${name} has a source the production policy cannot hold: ${bad || '(empty)'}`);
  }
  const rendered = readFileSync(join(customer, 'security-headers.conf.template'), 'utf8')
    .replace(/#.*$/gm, '')
    .replace(/\$\{(CUSTOMER_CSP_[A-Z_]+)\}/g, (_, name) => {
      if (!(name in values)) throw new Error(`security-headers.conf.template uses \${${name}}, which this renderer does not know`);
      return values[name];
    });
  const out = addHeaders(rendered);
  if (!out['Content-Security-Policy']) throw new Error('security-headers.conf.template sets no Content-Security-Policy');
  if (reportUri) {
    if (!/^\/[\w/-]+$/.test(reportUri)) throw new Error(`reportUri must be a same-origin path, got ${reportUri}`);
    out['Content-Security-Policy'] += `; report-uri ${reportUri}`;
  }
  return out;
}

function addHeaders(snippet) {
  const out = {};
  for (const m of snippet.replace(/#.*$/gm, '').matchAll(/^add_header\s+(\S+)\s+"((?:[^"\\]|\\.)*)"\s+always;/gm)) out[m[1]] = m[2];
  return out;
}

export function apiSecurityHeaders() {
  return addHeaders(readFileSync(join(customer, 'security-headers-api.conf'), 'utf8'));
}

export function lookSecurityHeaders() {
  return addHeaders(readFileSync(join(customer, 'security-headers-look.conf'), 'utf8'));
}

export function voiceSecurityHeaders() {
  return addHeaders(readFileSync(join(customer, 'security-headers-voice.conf'), 'utf8'));
}
