#!/usr/bin/env node
import { AUTO_REVERT_BRANCH, armed, judgeStaleMain, makeIo } from './journey-seal.mjs';
import { HELD_LABELS, HELD_TOKEN, githubIo, notUpdated } from './journeys-revive.mjs';
import { githubToken } from './github-fetch.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export const waiting = (pr, repo) =>
  armed(pr) &&
  !pr.draft &&
  pr.base?.ref === 'main' &&
  pr.head?.repo?.full_name === repo &&
  !AUTO_REVERT_BRANCH.test(String(pr.head?.ref ?? '')) &&
  !(pr.labels ?? []).some((l) => HELD_LABELS.includes(l?.name ?? l));

export async function refresh({ repo, io }) {
  const out = [];
  for (const pr of (await io.openPulls()).filter((p) => waiting(p, repo))) {
    const stale = await judgeStaleMain({
      head: pr.head.sha,
      mainRef: 'main',
      paths: await io.files(pr.number),
      compare: io.compare,
      treeFiles: io.treeFiles,
    });
    const crossed = !stale.ok && stale.kinds.includes('yours');
    if (!crossed) continue;
    const r = await io.updateBranch(pr);
    out.push(`#${pr.number}: ${r.ok ? 'brought up to date with main' : notUpdated(r)}; ${stale.lines[0]}`);
  }
  return out;
}

if (isEntry(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY;
  const mint = async () => {
    const { mintToken } = await import('./app-token.mjs');
    const token = await mintToken({ pem: process.env.FACTORY_APP_KEY, repo, spec: HELD_TOKEN });
    console.log(`::add-mask::${token}`);
    return token;
  };
  const { openPulls, updateBranch } = githubIo(repo, process.env.DRY_RUN === '1' ? {} : { writeToken: mint });
  const lines = await refresh({ repo, io: { ...makeIo(repo, githubToken()), openPulls, updateBranch } });
  console.log(lines.length ? lines.join('\n') : 'main crossed no armed pull request');
}
