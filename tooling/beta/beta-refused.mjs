/**
 * A refused main reaches a builder (#11417): while the beta refuses main and stays on an older commit, one `bug` + `beta`
 * issue on this repo says so, which the pull hands out first. From 01:55 UTC on 29 Nov 2026 every main was refused for
 * 11 hours, and nobody heard of it until someone filed it by hand.
 *
 * One issue per stuck commit: the first refused round opens it, each later main refused while the beta is still stuck
 * on that commit is one comment on it, and the first round the beta is up on another commit with nothing refused closes
 * it. refused-issue.json in the beta's folder records it; before a new issue its marker is searched for on the repo, so
 * a pass that died after creating one adopts it. beta-host.mjs serve runs it after each round.
 *
 * What an issue names: the refused commit, the round's reason and the TEST funds check's findings, which name keys and
 * hosts, never a value (beta-host.mjs fundsCheck). This repo is public: nothing else from the box goes in it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { marker } from './beta-reports.mjs';

export const refusedIssuePath = (root) => path.join(root, 'refused-issue.json');

const short = (sha) => String(sha ?? '').slice(0, 9);
const READ_ON_BOX = 'On the box: `node tooling/beta/beta-host.mjs status` and `~/.intafaced/beta/round.log`.';

function refusalFacts(refused) {
  const lines = [`- Refused: main ${short(refused.sha)} at ${refused.at}`, `- Why: ${refused.reason}`];
  for (const f of refused.findings ?? [])
    lines.push(
      `- Check: \`${String(f)
        .replace(/[`\r\n]+/g, ' ')
        .slice(0, 300)}\``,
    );
  return lines.join('\n');
}

/**
 * What a pass does, from the round's status.json and the issue filed before (`{ key, issue, stuckOn, sha }` or null).
 * Pure. Returns the actions in order: `{ kind: 'close', issue, body }`, `{ kind: 'open', key, stuckOn, sha, title, body }`
 * or `{ kind: 'comment', issue, sha, body }`.
 */
export function planRefused({ status, filed }) {
  const actions = [];
  const refused = status?.refused?.sha ? status.refused : null;
  const stuckOn = status?.sha ?? null;
  let open = filed?.issue ? filed : null;
  // Up on another commit with nothing refused: the beta moved past the commit it was stuck on.
  if (open && !refused && status?.state === 'up' && stuckOn && stuckOn !== open.stuckOn) {
    actions.push({
      kind: 'close',
      issue: open.issue,
      body: `The beta is up on ${short(stuckOn)} with no main refused (status.json at ${status.at ?? 'unknown'}), so it is no longer stuck on ${short(open.stuckOn)}. Closed by beta-refused.mjs.\n`,
    });
    open = null;
  }
  if (!refused || !stuckOn) return actions;
  if (open && open.stuckOn !== stuckOn) {
    actions.push({
      kind: 'close',
      issue: open.issue,
      body: `The beta moved off ${short(open.stuckOn)}; a refusal while it serves ${short(stuckOn)} is its own issue. Closed by beta-refused.mjs.\n`,
    });
    open = null;
  }
  if (!open) {
    const key = `main-refused:${stuckOn}`;
    actions.push({
      kind: 'open',
      key,
      stuckOn,
      sha: refused.sha,
      title: `beta: main ${short(refused.sha)} refused (${refused.reason}); the beta stays on ${short(stuckOn)}`,
      body: `${marker(key)}\nThe beta refused a new main and still serves ${short(stuckOn)}, so testers get no fix merged since. Every later main refused while it is stuck here is a comment below; the first round up on a later main closes this.\n\n${refusalFacts(refused)}\n\n${READ_ON_BOX}\n\nPass: a main later than ${short(stuckOn)} is up on the beta and \`status.json\` has no \`refused\`.\n`,
    });
  } else if (open.sha !== refused.sha) {
    actions.push({ kind: 'comment', issue: open.issue, sha: refused.sha, body: `Refused again.\n\n${refusalFacts(refused)}\n` });
  }
  return actions;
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

/**
 * One pass: plan, then carry out each action with `deps` (beta-reports.mjs ghDeps: find, open, comment, close), saving the
 * record after each, so a failed call loses nothing done before it. Returns the log lines.
 */
export function refusedPass({ status, file, deps }) {
  let filed = readJson(file);
  const lines = [];
  for (const a of planRefused({ status, filed })) {
    if (a.kind === 'close') {
      deps.close(a);
      filed = null;
      fs.rmSync(file, { force: true });
      lines.push(`refused issue: #${a.issue} closed, the beta is no longer stuck`);
    } else if (a.kind === 'open') {
      const issue = deps.find(a.key) ?? deps.open(a);
      filed = { key: a.key, issue, stuckOn: a.stuckOn, sha: a.sha };
      writePrivate(file, filed);
      lines.push(`refused issue: main ${short(a.sha)} refused, stuck on ${short(a.stuckOn)}: issue #${issue}`);
    } else {
      deps.comment(a);
      filed = { ...filed, sha: a.sha };
      writePrivate(file, filed);
      lines.push(`refused issue: main ${short(a.sha)} refused too, commented on #${a.issue}`);
    }
  }
  return lines;
}
