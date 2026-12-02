/**
 * The beta out of `up` reaches a builder (#12396): once status.json has read anything but `up` (down, updating, refused,
 * blocked, or no status at all) for more than 10 minutes, one `bug` + `beta` issue on this repo says so, which the pull
 * hands out first; the first pass that finds it `up` again closes it. On 2 Dec 2026 the beta read `down` from 02:27 to
 * 02:46 UTC after an unclean restart, and nobody heard of it.
 *
 * down-issue.json in the beta's folder records when the beta left `up` and the issue filed, so a restarted supervisor
 * counts from the real start; before a new issue its marker is searched for on the repo, so a pass that died after
 * creating one adopts it. beta-host.mjs serve runs it every minute, rounds included.
 *
 * What an issue names: the state, the commit served, the round's reason and since when. This repo is public: nothing
 * else from the box goes in it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { marker } from './beta-reports.mjs';

/** How long the beta may be out of `up` before an issue opens: a move, with its 5-minute readied wait, fits in it. */
export const DOWN_ISSUE_AFTER_MS = 10 * 60_000;

export const downIssuePath = (root) => path.join(root, 'down-issue.json');

const short = (sha) => String(sha ?? '').slice(0, 9);
// This repo is public: a reason quoting git's stderr names the box's paths, so each absolute path reads <path>.
const oneLine = (s, max) =>
  String(s ?? '')
    .replace(/[`\r\n]+/g, ' ')
    .replace(/(?:~|\/)(?:\/?[\w.@+-]+)*\/[\w.@+-]+/g, '<path>')
    .slice(0, max);

/**
 * What a pass does, from status.json and the record (`{ since, issue? }` or null) at `now`. Pure. Returns the record to
 * keep (null: none) and the actions: `{ kind: 'close', issue, body }` or `{ kind: 'open', key, title, body }`.
 */
function planDown({ status, filed, now }) {
  if (status?.state === 'up') {
    if (!filed?.issue) return { filed: null, actions: [] };
    return {
      filed: null,
      actions: [
        {
          kind: 'close',
          issue: filed.issue,
          body: `The beta is up again on ${short(status.sha)} (status.json at ${status.at ?? 'unknown'}). Closed by beta-down.mjs.\n`,
        },
      ],
    };
  }
  const since = filed?.since ?? now;
  const kept = { ...filed, since };
  if (filed?.issue || now - since <= DOWN_ISSUE_AFTER_MS) return { filed: kept, actions: [] };
  const state = status?.state ?? 'no status';
  const at = new Date(since).toISOString();
  const key = `beta-down:${at}`;
  const reason = oneLine(status?.reason ?? status?.why, 200);
  return {
    filed: kept,
    actions: [
      {
        kind: 'open',
        key,
        title: `beta: not up for more than ${DOWN_ISSUE_AFTER_MS / 60_000} minutes (${state}${reason ? `: ${reason}` : ''})`,
        body: `${marker(key)}\nThe beta has not been \`up\` since ${at}, so testers see the resting or updating page instead of the app.\n\n- State: ${state}\n- Serves: ${status?.sha ? short(status.sha) : 'no commit'}\n- Why: ${reason || 'none given'}\n\nOn the box: \`node tooling/beta/beta-host.mjs status\` and \`~/.intafaced/beta/round.log\`.\n\nPass: the beta is \`up\` again; the first pass that reads it closes this.\n`,
      },
    ],
  };
}

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
const writePrivate = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
};

/** One pass: plan, keep the record, then carry out each action with `deps` (beta-reports.mjs ghDeps). Returns log lines. */
export function downPass({ status, file, deps, now = Date.now() }) {
  const plan = planDown({ status, filed: readJson(file), now });
  const lines = [];
  for (const a of plan.actions) {
    if (a.kind === 'close') {
      deps.close(a);
      lines.push(`down issue: #${a.issue} closed, the beta is up again`);
    } else {
      const issue = deps.find(a.key) ?? deps.open(a);
      plan.filed = { ...plan.filed, issue };
      lines.push(
        `down issue: the beta is ${status?.state ?? 'without a status'} since ${new Date(plan.filed.since).toISOString()}: issue #${issue}`,
      );
    }
  }
  if (plan.filed) writePrivate(file, plan.filed);
  else fs.rmSync(file, { force: true });
  return lines;
}
