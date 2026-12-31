import fs from 'node:fs';
import path from 'node:path';
import { ROOMS } from './beta-rooms-list.mjs';

/** The service's own folder and every workspace package it stands on. */
export function partsOf(name, repo, group = 'services') {
  const seen = new Set();
  const visit = (dir) => {
    if (seen.has(dir)) return;
    seen.add(dir);
    const file = path.join(repo, dir, 'package.json');
    const { dependencies = {} } = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    for (const [name, version] of Object.entries(dependencies))
      if (String(version).startsWith('workspace:')) visit(`packages/${name.split('/').at(-1)}`);
  };
  visit(`${group}/${name}`);
  return [...seen].sort();
}

/**
 * The folders that only the rooms stand on. The beta's own build doesn't hold them: they are built where the rooms start (beta-rooms.mjs), and
 * the beta leaves them where they are when it takes another build.
 */
export function roomsOnly(repo, rooms = ROOMS) {
  const ours = new Set(rooms.map((room) => room.service));
  const theirs = new Set(
    ['services', 'apps'].flatMap((group) =>
      fs.existsSync(path.join(repo, group))
        ? fs.readdirSync(path.join(repo, group)).flatMap((name) => (ours.has(name) ? [] : partsOf(name, repo, group)))
        : [],
    ),
  );
  return new Set([...ours].flatMap((service) => partsOf(service, repo)).filter((dir) => !theirs.has(dir)));
}
