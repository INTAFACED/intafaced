const NOTIFY_UNREAD_CAP_UNSET = 'notify.unread_cap_unset' as const;

export type InboxSettings = {
  readonly pageSize: number | null;
  readonly unreadCap: number | null;
  readonly retentionDays: number | null;
};

export const BLANK_INBOX_SETTINGS: InboxSettings = { pageSize: null, unreadCap: null, retentionDays: null };

function positive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && Math.floor(value) >= 1 ? Math.floor(value) : null;
}

export function describeInboxPolicy(settings: InboxSettings = BLANK_INBOX_SETTINGS) {
  const pageSize = positive(settings.pageSize);
  const unreadCap = positive(settings.unreadCap);
  const retentionDays = positive(settings.retentionDays);
  return {
    pageSize,
    pageSizeUnsetCode: pageSize === null ? ('notify.list_limit_unset' as const) : null,
    unreadCap,
    unreadCapUnsetCode: unreadCap === null ? NOTIFY_UNREAD_CAP_UNSET : null,
    retentionDays,
    retention: retentionDays === null ? ('keeps_every_row' as const) : ('days' as const),
    inventsLimits: false as const,
  };
}

export type InboxPolicySummary = ReturnType<typeof describeInboxPolicy>;
