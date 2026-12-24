#!/usr/bin/env node
// After each merge, brings the pull requests waiting to go in up to date when main moved in the code they change: the
// merge seal refuses them until they are. Until the launch it refuses none for that, so this does nothing (phase.mjs).
import { mintToken } from './app-token.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { judgeStaleMain, reader } from './merge-seal.mjs';
import { building } from './phase.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

const HELD_LABELS = ['blocked', 'parked', 'factory-fix'];
const TOKEN = { repositories: ['intafaced'], permissions: { contents: 'write', pull_requests: 'write', workflows: 'write' } };

export const waiting = (pr, repo) =>
  Boolean(pr.auto_merge) && !pr.draft && pr.head?.repo?.full_name === repo && !(pr.labels ?? []).some((l) => HELD_LABELS.includes(l.name));

export async function refresh({ repo, io, update, early = building }) {
  const out = [];
  if (early) return out;
  for (let page = 1; ; page++) {
    const pulls = await io.get(`/repos/${repo}/pulls?state=open&base=main&per_page=100&page=${page}`);
    for (const pr of pulls.filter((p) => waiting(p, repo))) {
      try {
        const stale = await judgeStaleMain({ head: pr.head.sha, files: await io.files(pr.number), compare: io.compare, early });
        if (stale.state === 'fail') out.push(`#${pr.number}: ${await update(pr)}; ${stale.why}`);
      } catch (e) {
        // GitHub's limit stops the whole job; anything else leaves this one pull request as it is.
        if (/\b(?:403|429)\b/.test(e.message)) throw e;
        out.push(`#${pr.number}: left as it is, ${e.message}`);
      }
    }
    if (pulls.length < 100) return out;
  }
}

if (isEntry(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY;
  let token;
  const update = async (pr) => {
    if (!token) {
      token = await mintToken({ pem: process.env.FACTORY_APP_KEY, repo, spec: TOKEN });
      console.log(`::add-mask::${token}`);
    }
    const res = await githubFetch(`/repos/${repo}/pulls/${pr.number}/update-branch`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
      body: JSON.stringify({ expected_head_sha: pr.head.sha }),
    });
    if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on updating #${pr.number}: stopping`);
    return res.ok ? 'brought up to date with main' : `GitHub did not update it (${res.status}): whoever opened it merges main`;
  };
  const lines = await refresh({ repo, io: reader(repo, githubToken()), update });
  console.log(lines.length ? lines.join('\n') : 'main crossed no waiting pull request');
}
