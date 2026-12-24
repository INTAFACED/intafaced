#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
export const REPORT_REPO = 'INTAFACED/intafaced';
// What a tester did and what the venue told them is read only here. The public board gets a title that calls a builder and names nothing.
const PRIVATE_REPO = 'INTAFACED/project-state';
const REPORT_LABELS = Object.freeze(['bug', 'beta']);
const STAGE_WORDS = {
  signedUp: 'signed up',
  wallet: 'wallet made',
  funded: 'funded',
  desk: 'desk reached',
  firstOrder: 'submit after preview',
};
export const marker = (key) => `<!-- beta-report: ${key} -->`;
const WORDS_MAX = 200;
const quoted = (text) =>
  `\`${String(text ?? '(no words)')
    .replace(/[`\r\n]+/g, ' ')
    .slice(0, WORDS_MAX)}\``;
const stageOf = (row) => (row.lastStage ? STAGE_WORDS[row.lastStage] : 'none yet');

function stuckFacts(row) {
  const lines = [
    `- Account: \`${row.accountId}\``,
    `- Stage reached: ${stageOf(row)}`,
    `- Why STUCK: ${row.stuck}`,
    `- Last call: ${row.lastAction ? `${row.lastAction.call} answered ${row.lastAction.status} at ${row.lastAction.at}` : 'none'}`,
  ];
  for (const f of row.refusals ?? [])
    lines.push(`- Venue refused ${f.path} ${f.status}${f.code ? ` ${f.code}` : ''} x${f.count}, last ${f.at}: ${quoted(f.text)}`);
  for (const e of row.errors ?? []) lines.push(`- Error ${e.call} ${e.status}${e.code ? ` ${e.code}` : ''} x${e.count}, last ${e.at}`);
  return lines.join('\n');
}

const READ_ON_BOX = "Read the tester's whole record on the box: `node tooling/beta/beta-host.mjs testers`.";

export const REPORTS_PER_DAY = 10;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const FOR_THE_BUILDER = 'A builder is called by a public issue that names only this number. Whoever repairs it closes both.';
// A report from before 24 December 2026 has `issue`, a public number: it counts as filed, and nothing more is written there.
const isFiled = (had) => Boolean(had?.kept ?? had?.issue);
const idleLine = (row) => `- \`${row.accountId}\` at "${stageOf(row)}": ${row.stuck}`;

export function planReports({ rows, front = [], filed = {}, now = Date.now(), opened = {} }) {
  const actions = [];
  const record = {};
  const idle = [];
  for (const g of front) {
    if (!g.report || isFiled(filed[g.key])) continue;
    const seen = `- Seen: ${g.viewers} tester(s), ${g.times} time(s), first ${g.first}, last ${g.last}`;
    actions.push(
      g.kind === 'identity'
        ? {
            kind: 'open',
            key: g.key,
            title: `beta: a tester's identity call failed: ${g.call} answered ${g.status}${g.code ? ` ${g.code}` : ''}`,
            body: `The beta's public front saw an identity call fail (tooling/beta/beta-front.mjs), signed in or out.\n\n- Call: \`${g.call}\`\n- Answered: ${g.status}${g.code ? ` \`${g.code}\`` : ''}\n${seen}\n\n${READ_ON_BOX}\n\n${FOR_THE_BUILDER}\n\n${marker(g.key)}\n`,
          }
        : {
            kind: 'open',
            key: g.key,
            title: `beta: the app crashed on ${g.where}: ${g.error}`,
            body: `The beta app's page sent an uncaught ${g.error === 'rejection' ? 'promise rejection' : 'error'} (tooling/beta/beta-front.mjs BEACON_PATH).\n\n- Room: \`${g.where}\`\n- Words: ${quoted(g.message)}\n${seen}\n\n${READ_ON_BOX}\n\n${FOR_THE_BUILDER}\n\n${marker(g.key)}\n`,
          },
    );
  }
  for (const row of rows) {
    if (row.agents) continue;
    const key = `stuck:${row.accountId}`;
    if (row.stuck && row.stuckKind !== 'idle') {
      record[key] = row.stuckSince;
      const had = filed[key];
      const said = isFiled(had) && had.stuckSince === row.stuckSince;
      if (!said && had?.kept)
        actions.push({
          kind: 'comment',
          key,
          kept: had.kept,
          call: had.call,
          body: `Seen STUCK again.\n\n${stuckFacts(row)}\n`,
          record: { ...had, stuckSince: row.stuckSince },
        });
      else if (!said)
        actions.push({
          kind: 'open',
          key,
          title: `beta: tester ${row.accountId.slice(0, 8)} is stuck at "${stageOf(row)}"`,
          body: `A beta tester is STUCK (tooling/beta/beta-testers.mjs).\n\n${stuckFacts(row)}\n\n${READ_ON_BOX}\n\n${FOR_THE_BUILDER}\n\n${marker(key)}\n`,
          record: { stuckSince: row.stuckSince },
        });
    } else {
      record[key] = null;
      if (row.stuck) idle.push(row);
    }
    for (const h of row.help ?? []) {
      const helpKey = `help:${h.id}`;
      if (isFiled(filed[helpKey])) continue;
      actions.push({
        kind: 'open',
        key: helpKey,
        title: `beta: tester ${row.accountId.slice(0, 8)} asked for help (${h.category})`,
        body: [
          'A beta tester opened a help request from /support.',
          '',
          `- Account: \`${row.accountId}\``,
          `- Request: \`${h.id}\`, category ${h.category}, opened ${h.at}, now ${h.status}`,
          `- Stage reached: ${stageOf(row)}${row.stuck ? ` (STUCK: ${row.stuck})` : ''}`,
          `- Last call: ${row.lastAction ? `${row.lastAction.call} answered ${row.lastAction.status} at ${row.lastAction.at}` : 'none'}`,
          '',
          `The tester's own words stay on the box. ${READ_ON_BOX}`,
          '',
          FOR_THE_BUILDER,
          '',
          marker(helpKey),
          '',
        ].join('\n'),
        record: { stuckSince: null },
      });
    }
  }
  const day = dayOf(now);
  if (idle.length) {
    const key = `idle:${day}`;
    const had = filed[key];
    const accounts = idle.map((r) => r.accountId);
    if (!isFiled(had))
      actions.push({
        kind: 'open',
        key,
        title: `beta: ${idle.length} tester${idle.length === 1 ? '' : 's'} idle in the stage report on ${day}`,
        body: [
          `No new stage during the observation window. Someone may still be reading the desk or have finished without trading. This daily observation alone does not establish a fault.`,
          '',
          ...idle.map(idleLine),
          '',
          READ_ON_BOX,
          '',
          marker(key),
          '',
        ].join('\n'),
        record: { accounts },
      });
    else {
      const fresh = idle.filter((r) => !(had.accounts ?? []).includes(r.accountId));
      if (fresh.length && had.kept)
        actions.push({
          kind: 'comment',
          key,
          kept: had.kept,
          body: `Idle since:\n\n${fresh.map(idleLine).join('\n')}\n`,
          record: { ...had, accounts: [...(had.accounts ?? []), ...fresh.map((r) => r.accountId)] },
        });
    }
  }
  let room = Math.max(0, REPORTS_PER_DAY - (opened.day === day ? (opened.count ?? 0) : 0));
  const held = [];
  const allowed = actions.filter((a) => {
    if (a.kind !== 'open') return true;
    if (room > 0) {
      room -= 1;
      return true;
    }
    held.push(a.key);
    return false;
  });
  return { actions: allowed, now: record, held };
}

const gh = (args, input) => spawnSync('gh', args, { input, encoding: 'utf8', timeout: 60_000 });

export function ghDeps(sh = gh, repo = REPORT_REPO, labels = REPORT_LABELS) {
  const run = (args, input) => {
    const r = sh(args, input);
    if (r.status !== 0)
      throw new Error(
        `gh ${args.slice(0, 2).join(' ')} failed: ${String(r.stderr || r.error?.message || '')
          .trim()
          .slice(0, 300)}`,
      );
    return String(r.stdout ?? '');
  };
  return {
    find(key) {
      const out = run([
        'issue',
        'list',
        '-R',
        repo,
        '--state',
        'all',
        '--label',
        'beta',
        '--search',
        `"beta-report: ${key}" in:body`,
        '--json',
        'number,body',
      ]);
      return JSON.parse(out || '[]').find((i) => String(i.body).includes(marker(key)))?.number ?? null;
    },
    titled(title) {
      const out = run(['issue', 'list', '-R', repo, '--state', 'all', '--search', `"${title}" in:title`, '--json', 'number,title']);
      return JSON.parse(out || '[]').find((i) => i.title === title)?.number ?? null;
    },
    open({ title, body }) {
      const out = run(
        ['issue', 'create', '-R', repo, ...labels.flatMap((l) => ['--label', l]), '--title', title, '--body-file', '-'],
        body,
      );
      const n = Number(out.trim().match(/\/issues\/(\d+)\s*$/)?.[1]);
      if (!Number.isInteger(n)) throw new Error(`gh issue create named no issue: ${out.trim().slice(0, 200)}`);
      return n;
    },
    comment({ issue, body }) {
      run(['issue', 'comment', String(issue), '-R', repo, '--body-file', '-'], body);
    },
    close({ issue, body }) {
      run(['issue', 'comment', String(issue), '-R', repo, '--body-file', '-'], body);
      run(['issue', 'close', String(issue), '-R', repo]);
    },
  };
}

/** Files a report: the facts in the private repository, then one public issue that calls a builder to it and says nothing else. */
export function reportDeps(sh = gh) {
  const facts = ghDeps(sh, PRIVATE_REPO, ['beta']);
  const board = ghDeps(sh);
  return {
    open(a) {
      const kept = facts.find(a.key) ?? facts.open(a);
      if (a.key.startsWith('idle:')) return { kept };
      // builders.mjs reads the kind of report from the hidden marker, and starts with a tester who asked for help
      const title = `Repair project-state#${kept}`;
      return { kept, call: board.titled(title) ?? board.open({ title, body: `${marker(`${a.key.split(':')[0]}:`)}\n` }) };
    },
    comment({ kept, call, body }) {
      facts.comment({ issue: kept, body });
      if (call) board.comment({ issue: call, body: 'Seen again.\n' });
    },
  };
}

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writePrivate = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
};
const reportsPath = (root) => path.join(root, 'reports.json');

export function runReports({ rows, front = [], file, deps, now = Date.now() }) {
  const doc = readJson(file, null) ?? { kind: 'intafaced-beta-reports', filed: {} };
  const day = new Date(now).toISOString().slice(0, 10);
  if (doc.opened?.day !== day) doc.opened = { day, count: 0 };
  const plan = planReports({ rows, front, filed: doc.filed, now, opened: doc.opened });
  const lines = [];
  const save = () => writePrivate(file, doc);
  for (const a of plan.actions) {
    if (a.kind === 'open') {
      const at = deps.open(a);
      doc.opened.count += 1;
      doc.filed[a.key] = { ...a.record, ...at };
      lines.push(`reports: ${a.key} is project-state#${at.kept}`);
    } else {
      deps.comment(a);
      doc.filed[a.key] = a.record;
      lines.push(`reports: ${a.key} commented on project-state#${a.kept}`);
    }
    save();
  }
  if (plan.held.length)
    lines.push(`reports: daily cap of ${REPORTS_PER_DAY} new issues reached; held for a later day: ${plan.held.join(', ')}`);
  for (const [key, since] of Object.entries(plan.now))
    if (isFiled(doc.filed[key]) && since === null && doc.filed[key].stuckSince !== null)
      doc.filed[key] = { ...doc.filed[key], stuckSince: null };
  save();
  return lines;
}

async function main(argv) {
  if (argv[0] !== 'pass') throw new Error('usage: beta-reports.mjs pass [--root <dir>] [--dry]');
  const i = argv.indexOf('--root');
  const root = i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : path.join(os.homedir(), '.intafaced', 'beta');
  const { readView } = await import('./beta-testers.mjs');
  const { rows, helpUnread, front } = await readView({ root, keep: !argv.includes('--dry') });
  if (helpUnread) console.log(`reports: help requests not read: ${helpUnread}`);
  if (argv.includes('--dry'))
    return void console.log(JSON.stringify(planReports({ rows, front, filed: readJson(reportsPath(root), {})?.filed }), null, 2));
  for (const line of runReports({ rows, front, file: reportsPath(root), deps: reportDeps() })) console.log(line);
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`beta-reports: ${err.message}`);
    process.exit(1);
  });
}
