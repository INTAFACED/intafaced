#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const failures = [];

const read = (...parts) => {
  const file = join(ROOT, ...parts);
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
};

const callsWithApp = (source, name) => {
  let inBlock = false;
  const code = source
    .split('\n')
    .filter((raw) => {
      const line = raw.trim();
      if (inBlock) {
        if (line.includes('*/')) inBlock = false;
        return false;
      }
      if (line.startsWith('/*')) {
        if (!line.includes('*/')) inBlock = true;
        return false;
      }
      return !(line.startsWith('//') || line.startsWith('*'));
    })
    .join('\n');
  return new RegExp(`(^|[^\\w.])${name}\\s*\\(\\s*app\\b`, 'm').test(code);
};

const adminApi = read('services', 'svc-edge', 'src', 'admin-api.ts');

const routes = read('services', 'svc-edge', 'src', 'routes.ts');
if (!routes) {
  failures.push('services/svc-edge/src/routes.ts is missing — the edge route table is where killability is decided');
} else {
  const entries = [...routes.matchAll(/\{\s*prefix:\s*'([^']+)'([^}]*)\}/g)];
  if (entries.length === 0) {
    failures.push('services/svc-edge/src/routes.ts declares no upstreams — the route table could not be parsed');
  }
  for (const [, prefix, rest] of entries) {
    if (!/\bmodule:\s*'[^']+'/.test(rest)) {
      failures.push(
        `svc-edge route "${prefix}" declares no \`module\` — it could never be killed (§14.6). ` +
          'State the module explicitly; do not derive it from the prefix.',
      );
    }
  }
}

if (adminApi && (!/ENFORCEABLE_MODULES/.test(adminApi) || !/OUTSIDE_THE_DOOR/.test(adminApi))) {
  failures.push(
    'svc-edge/src/admin-api.ts does not restrict kill-switch toggles to modules the edge can enforce — ' +
      'the toggle schema must reject any module with no prefix in the route table (ENFORCEABLE_MODULES / OUTSIDE_THE_DOOR ' +
      'from routes.ts). Arming a switch that refuses nothing is worse than having none (§14.6).',
  );
}

const compose = read('docker-compose.apps.yml');
if (!compose) {
  failures.push('docker-compose.apps.yml is missing — the gate cannot tell which services are reachable outside the edge');
} else if (routes) {
  const published = [];
  let current = null;
  let inServices = false;
  for (const line of compose.split('\n')) {
    if (line.startsWith('services:')) {
      inServices = true;
      continue;
    }
    if (!inServices) continue;
    if (/^[A-Za-z]/.test(line)) {
      inServices = false;
      continue;
    }
    const svc = /^ {2}([A-Za-z0-9_.-]+):\s*$/.exec(line);
    if (svc) {
      current = svc[1];
      continue;
    }
    if (current && /^ {4}ports:/.test(line)) published.push(current);
  }

  if (published.length === 0) {
    failures.push(
      'docker-compose.apps.yml — no published ports could be parsed, so the outside-the-door check would pass vacuously. ' +
        'Fix the parser rather than trusting the green.',
    );
  }

  const routed = new Set([...routes.matchAll(/\bmodule:\s*'([^']+)'/g)].map(([, m]) => m));
  const block = /OUTSIDE_THE_DOOR[^=]*=\s*\{([\s\S]*?)\n\};/.exec(routes);
  const outside = new Set(block ? [...block[1].matchAll(/^ {2}([a-z][a-z0-9-]*):/gm)].map(([, m]) => m) : []);

  for (const container of published) {
    if (!container.startsWith('svc-')) continue;
    const module = container.slice('svc-'.length);
    if (module === 'edge') continue;
    if (routed.has(module)) continue;
    if (outside.has(module)) continue;
    failures.push(
      `${container} publishes a host port but has no prefix in svc-edge/src/routes.ts. The kill-switch is an onRequest ` +
        `hook on the edge, so it cannot refuse traffic that never crosses the edge — "${module}" is UNKILLABLE (§14.6). ` +
        'Route it through the edge, or record it in OUTSIDE_THE_DOOR with a reason so the console refuses to pretend.',
    );
  }
}

const controlPlane = read('services', 'svc-edge', 'src', 'control-plane.ts');
if (!controlPlane) {
  failures.push('services/svc-edge/src/control-plane.ts is missing — nothing enforces the operator kill-switch');
} else {
  if (!/addHook\(\s*'onRequest'/.test(controlPlane)) {
    failures.push(
      'the kill-switch is not an `onRequest` hook in control-plane.ts — a guard inside one handler protects that handler, not the door',
    );
  }
  if (!/catch[\s\S]{0,200}refused:\s*true/.test(controlPlane)) {
    failures.push('control-plane.ts does not refuse when the kill-switch check throws — a safety control MUST fail closed (§14.6)');
  }
  if (!/registerAdminRoutes/.test(controlPlane)) {
    failures.push('control-plane.ts registers no admin routes — apps/admin would have nothing to reach');
  }
}

const edgeIndex = read('services', 'svc-edge', 'src', 'index.ts');
if (!edgeIndex) {
  failures.push('services/svc-edge/src/index.ts is missing');
} else {
  for (const fn of ['registerKillSwitchGuard', 'registerAdminRoutes']) {
    if (!callsWithApp(edgeIndex, fn)) {
      failures.push(`svc-edge/src/index.ts never calls ${fn}(app, …) — the control plane is not wired into the running edge`);
    }
  }
}

if (!adminApi) {
  failures.push('services/svc-edge/src/admin-api.ts is missing — the control plane has no authorisation');
} else {
  for (const scope of ['admin:write', 'admin:treasury', 'ledger:ops']) {
    if (!adminApi.includes(scope)) {
      failures.push(
        `svc-edge/src/admin-api.ts does not require "${scope}" — halting a market and halting the money plane are different authorities`,
      );
    }
  }
  if (!/requireMfa|INTERACTIVE_ONLY/.test(adminApi)) {
    failures.push('svc-edge/src/admin-api.ts enforces no second factor on operator actions (§9)');
  }
}

const ledgerRoutes = read('crates', 'svc-ledger', 'src', 'door', 'mod.rs');
const ledgerFreeze = read('crates', 'svc-ledger', 'src', 'door', 'freeze.rs');
if (!ledgerRoutes || !ledgerFreeze) {
  failures.push('crates/svc-ledger/src/door/mod.rs or door/freeze.rs is missing');
} else {
  for (const path of ['/operator/freeze', '/operator/unfreeze']) {
    const routed = new RegExp(`op\\(\\s*"POST",\\s*"${path}",\\s*Books,`).test(ledgerRoutes);
    const ownAuthority = ledgerRoutes.includes('Authority::Books => require_scope(p, "ledger:ops")');
    const answered = ledgerFreeze.includes(`("POST", "${path}") =>`);
    if (!routed || !ownAuthority || !answered) {
      failures.push(
        `svc-ledger does not serve POST ${path} behind ledger:ops — \`posting_freeze\` is durable and attributed but ` +
          'unreachable, so the platform emergency stop needs a redeploy (§4.2, §14.6)',
      );
    }
  }
}

if (!read('apps', 'admin', 'src', 'lib', 'control-plane-client.ts')) {
  failures.push('apps/admin has no control-plane client — §14.6 requires the kill-switch be reachable FROM apps/admin');
}
for (const route of ['kill-switch', 'ledger-freeze']) {
  if (!read('apps', 'admin', 'src', 'app', 'api', route, 'route.ts')) {
    failures.push(`apps/admin/src/app/api/${route}/route.ts is missing — the console cannot reach that switch`);
  }
}

const e2e = read('services', 'svc-edge', 'src', 'control-plane.e2e.test.ts');
if (!e2e) {
  failures.push('services/svc-edge/src/control-plane.e2e.test.ts is missing — the kill-switch has no end-to-end proof');
} else {
  const required = [
    ['REFUSES a new order', 'that a halted market refuses new orders'],
    ['STILL LETS A USER CANCEL', 'that a halted market still lets a user out'],
    ['edge.kill_switch_undecidable', 'that an errored switch check behaves as engaged'],
    ['ledger:ops', 'that the money-plane freeze needs its own authority'],
    ['previous:', 'that the audit trail records the prior state'],
    ['money modules — same kill surface (D26-P2-10)', 'that every live money module is armed from /admin/kill-switches'],
    ['REFUSES each money module sample door once killed', 'that pay/bank/p2p/trade refuse under kill'],
    ['/api/trade/trpc/convert.accept', 'that convert is proved under the shared kill surface'],
    ['/api/agents/trpc/run.complete', 'that agents metering is killable from the same surface'],
  ];
  for (const [needle, what] of required) {
    if (!e2e.includes(needle)) {
      failures.push(`control-plane.e2e.test.ts no longer asserts ${what} ("${needle}" not found)`);
    }
  }

  const moneyUnit = read('services', 'svc-edge', 'src', 'money-routes.kill-switch.test.ts');
  if (!moneyUnit) {
    failures.push(
      'services/svc-edge/src/money-routes.kill-switch.test.ts is missing — D26-P2-10 money-route kill matrix has no unit proof',
    );
  } else {
    for (const [needle, what] of [
      ['MONEY_PUBLIC_DOORS', 'that the unit suite walks the config money-door catalogue'],
      ['refuses every named money commitment when that module is killed', 'that every catalogue door refuses under kill'],
      ['covers remaining money routes after prior land', 'that residual money doors stay covered after #1683'],
      ['MONEY_KILL_RESIDUAL_DOOR_IDS', 'that the residual door id list is asserted'],
    ]) {
      if (!moneyUnit.includes(needle)) {
        failures.push(`money-routes.kill-switch.test.ts no longer asserts ${what} ("${needle}" not found)`);
      }
    }
  }

  const moneySurface = read('packages', 'config', 'src', 'money-kill-surface.ts');
  if (!moneySurface || !/MONEY_PUBLIC_DOORS/.test(moneySurface)) {
    failures.push('packages/config/src/money-kill-surface.ts is missing MONEY_PUBLIC_DOORS — money kill completeness has no catalogue');
  } else {
    for (const [needle, what] of [
      ['MONEY_KILL_RESIDUAL_DOOR_IDS', 'that residual money door ids are named'],
      ['assertMoneyKillResidualsPresent', 'that residual completeness is machine-checked'],
      ['trade.convert.accept', 'that convert is in the money kill catalogue'],
      ['pay.withdrawal.create', 'that withdrawal is in the money kill catalogue'],
      ['agents.run.complete', 'that agents metering is in the money kill catalogue'],
      ['assertMoneyRoutesHaveKillMapping', 'that an unmapped money prefix fails closed'],
    ]) {
      if (!moneySurface.includes(needle)) {
        failures.push(`money-kill-surface.ts no longer covers ${what} ("${needle}" not found)`);
      }
    }
  }

  const skipped = e2e.match(/\b(?:describe|it|test)\.(?:skip|todo|skipIf|runIf|concurrent\.skip)\b/g);
  if (skipped) {
    failures.push(
      `control-plane.e2e.test.ts contains ${skipped.length} skipped/conditional suite(s) (${[...new Set(skipped)].join(', ')}) — ` +
        'the kill-switch proof must run unconditionally. A gate that greps a test it never runs has proved nothing (§14.6).',
    );
  }
}

{
  const moneySurface = read('packages', 'config', 'src', 'money-kill-surface.ts');
  if (!moneySurface) {
    failures.push('packages/config/src/money-kill-surface.ts is missing — money-route kill mapping has no catalogue');
  } else {
    if (!/assertMoneyRoutesHaveKillMapping/.test(moneySurface)) {
      failures.push(
        'money-kill-surface.ts is missing assertMoneyRoutesHaveKillMapping — the fail-closed mapping check is not in the catalogue module',
      );
    }
    const modulesSrc = read('packages', 'config', 'src', 'modules.ts') ?? '';
    const custodial = new Set();
    for (const m of modulesSrc.matchAll(/id:\s*'([a-z][a-z0-9-]*)'[\s\S]*?custodial:\s*(true|false)/g)) {
      if (m[2] === 'true') custodial.add(m[1]);
    }
    if (custodial.size === 0) {
      failures.push('modules.ts custodial ids could not be parsed — money-route mapping would skip every prefix');
    }
    const moneyModules = new Set([...custodial, 'agents']);

    const doorRows = [...moneySurface.matchAll(/\{\s*id:\s*'([^']+)',\s*module:\s*'([^']+)',\s*method:\s*'[^']+',\s*path:\s*'([^']+)'/g)];
    if (doorRows.length === 0) {
      failures.push('MONEY_PUBLIC_DOORS could not be parsed — a mapping check that sees zero doors would pass vacuously');
    }

    const pathUnder = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

    if (routes) {
      const upstreams = [...routes.matchAll(/\{\s*prefix:\s*'([^']+)'([^}]*)\}/g)].map(([, prefix, rest]) => {
        const m = /\bmodule:\s*'([^']+)'/.exec(rest);
        return { prefix, module: m ? m[1] : '' };
      });
      if (upstreams.length === 0) {
        failures.push('UPSTREAMS could not be parsed for money-route kill mapping');
      }
      for (const u of upstreams) {
        if (!moneyModules.has(u.module)) continue;
        if (u.module === 'ledger') {
          failures.push(`money route prefix "${u.prefix}" maps to ledger — halt the book at /admin/ledger/freeze, not an /api prefix`);
          continue;
        }
        const covering = doorRows.filter(([, , module, path]) => module === u.module && pathUnder(path, u.prefix));
        if (covering.length === 0) {
          failures.push(
            `money route prefix "${u.prefix}" (module ${u.module}) has no kill mapping in MONEY_PUBLIC_DOORS — ` +
              'a new money door that is not in the catalogue cannot be proved killable from /admin/kill-switches (D26-P2-10)',
          );
        }
      }
      for (const [, id, module, path] of doorRows) {
        const match = [...upstreams].filter((u) => pathUnder(path, u.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0];
        if (!match) {
          failures.push(`money door "${id}" path ${path} matches no edge prefix — unmapped`);
        } else if (match.module !== module) {
          failures.push(`money door "${id}" path ${path} resolves to ${match.prefix} (${match.module}), catalogue says ${module}`);
        }
      }
    }
  }
}

if (failures.length > 0) {
  console.log('✖ kill-switch reachability (§14.6)');
  for (const f of failures) console.log(`    · ${f}`);
  process.exit(1);
}

console.log('✓ kill-switch reachability (§14.6, structural)');
console.log('    · every edge route names a module; only enforceable modules can be armed');
console.log('    · guard is an onRequest hook wired into the running edge, with a fail-closed catch');
console.log('    · nothing publishes a host port outside the door unrecorded');
console.log('    · the behavioural proof exists and is not skipped — it runs under `pnpm test`');
console.log('    · every live money edge prefix has a MONEY_PUBLIC_DOORS kill mapping (D26-P2-10)');
