import { useCommitted } from '../../shared/committed';
import { useMounted } from '../../shared/outside';
import { z } from 'zod';
import { usePreferences } from '../../shared/preferences';
import { useSession } from '../session';
import { stamp } from '../../shared/time';
import { Text } from './copy';

export function currentOwnerRecord<T extends { id: string }>(rows: readonly T[], id: string) {
  if (!z.string().guid().safeParse(id).success) return undefined;
  const matches = rows.filter((row) => row.id.toLowerCase() === id.toLowerCase());
  return matches.length === 1 ? matches[0] : undefined;
}

export function useBankView() {
  const { api, userId } = useSession();
  const mounted = useMounted();
  const view = { api, userId, href: location.href };
  const latest = useCommitted(view);
  return () => {
    const now = latest.current;
    return (
      mounted.current &&
      now.api === view.api &&
      now.userId === view.userId &&
      now.href === view.href &&
      location.href === view.href &&
      !!userId &&
      api.canWrite()
    );
  };
}

export function ReportedTime({ value }: { value: string }) {
  const { timeZone } = usePreferences();
  return Number.isFinite(Date.parse(value)) ? (
    <time dateTime={value} lang="en-GB" dir="auto">
      {stamp(value, timeZone)}
    </time>
  ) : (
    <Text k="components.date.unavailable" />
  );
}
