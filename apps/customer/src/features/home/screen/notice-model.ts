import type { Notice, NoticeStatus } from '../../public';

export type HomeNotice = Notice & { kind: 'incident' | 'maintenance' | 'announcement' };

export type HomeNotices = { banner: HomeNotice[]; strip: HomeNotice[] };

const drawable = (row: Notice): row is HomeNotice => row.kind === 'incident' || row.kind === 'maintenance' || row.kind === 'announcement';

const open = (rows: readonly Notice[], now: number): HomeNotice[] => {
  const seen = new Set<string>();
  return rows.filter(
    (row): row is HomeNotice =>
      drawable(row) &&
      row.status === 'published' &&
      !(row.endsAt !== null && Date.parse(row.endsAt) <= now) &&
      !seen.has(row.id) &&
      !!seen.add(row.id),
  );
};

export function homeNotices(
  status: NoticeStatus | null,
  announcements: readonly Notice[] | null,
  now: number,
  limit: number | null = null,
): HomeNotices {
  const banner = status ? open([...status.incidents, ...status.maintenance], now) : [];
  const started = (row: Notice) => row.startsAt === null || !(Date.parse(row.startsAt) > now);
  const strip =
    announcements && limit !== null
      ? open(
          announcements.filter((row) => row.kind === 'announcement' && started(row)),
          now,
        ).slice(0, limit)
      : [];
  return { banner, strip };
}
