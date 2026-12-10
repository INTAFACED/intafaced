import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { WORK_LIST_CAP_UNSET, type WorkItem, type WorkItemKind, type WorkItemSource } from '@intafaced/contracts/home-work-items';
import { dayTime } from './clock';
import { homeCopy } from './copy';
import { Button } from '@intafaced/ui/lit';
import { fmtAmount } from './deps';
import { Amount, Ghost, StateBlock, StatusTag } from './volt-parts';
import { HOME_CONFIG_UNWIRED, needsYouShown, ratioPercent, rowsShown, type NeedsYouShown, type WorkList as List } from './work-list';
import { useWorkList } from './work-list-data';
import { usePreferences } from '../../../shared/preferences';
import { useWhenSet } from '../../../shared/outside';
import { usePartnerWithdrawable } from '../../money';

/** The owners' copy keys Home words. A key this build does not know falls back to its kind's own words. */
const TITLE = {
  'identity.verification.start': 'Work verification start',
  'identity.verification.pending': 'Work verification pending',
  'identity.verification.rejected': 'Work verification rejected',
  'identity.verification.expired': 'Work verification expired',
  'identity.new_device.review': 'Work new device review',
  'bank.margin.call_open': 'Work margin call open',
  'bank.margin.liquidating': 'Work margin liquidating',
  'bank.card.frozen_by_you': 'Work card frozen by you',
  'bank.card.frozen_by_bank': 'Work card frozen by bank',
  'bank.card.frozen': 'Work kind card_frozen',
  'trade.margin_use.high': 'Work trade margin use high',
} as const;
const titleOf = (key: string) => (Object.hasOwn(TITLE, key) ? TITLE[key as keyof typeof TITLE] : undefined);
const KIND_TITLE = {
  verification: 'Work kind verification',
  new_device: 'Work kind new_device',
  margin_health: 'Work kind margin_health',
  loan_payment_due: 'Work kind loan_payment_due',
  card_frozen: 'Work kind card_frozen',
  payout_waiting: 'Work kind payout_waiting',
  margin_use: 'Work kind margin_use',
} as const satisfies Record<WorkItemKind, string>;
const SOURCE_NAME = {
  identity: 'Work source identity',
  bank: 'Work source bank',
  pay: 'Work source pay',
  trade: 'Work source trade',
} as const satisfies Record<WorkItemSource, string>;
const SEVERITY = {
  action: { status: 'pending', label: 'Work severity action' },
  warning: { status: 'failed', label: 'Work severity warning' },
  info: { status: 'working', label: 'Work severity info' },
} as const;

/**
 * What "Needs you" shows, for a page that draws it while `shown`: the list's last report, and `null` from the render it
 * leaves the page, so the inbox carries every notice again and a list drawn anew starts from nothing.
 */
export function useNeedsYou(shown: boolean): [NeedsYouShown | null, (next: NeedsYouShown | null) => void] {
  const [needsYou, setNeedsYou] = useState<NeedsYouShown | null>(null);
  const [wasShown, setWasShown] = useState(shown);
  if (shown !== wasShown) {
    setWasShown(shown);
    setNeedsYou(null);
  }
  return [shown ? needsYou : null, setNeedsYou];
}

/**
 * "Needs you" (HM-dashboard-03): what needs the person now, each row from its owner's record and opening the owner's
 * room. With the owner values blank the list is refused with its code; an owner that has not answered is named, so an
 * empty list never claims "nothing needs you" on a missing answer. `onShown` hears what the list shows (the page that
 * draws it reads `null` once it leaves: `useNeedsYou`), so Home's inbox does not show a notice a second time that an item here already carries.
 */
export function WorkList({
  hidden,
  testId,
  onShown,
  quietTitle = false,
}: {
  hidden: boolean;
  testId?: string;
  /** Inside Home A's "Your next step" card, whose heading names it: the list keeps its own name for screen readers only. */
  quietTitle?: boolean;
  onShown?: (shown: NeedsYouShown | null) => void;
}) {
  const { t } = homeCopy.useCopy();
  const { list, retry } = useWorkList();
  // Once it has settled, a re-read (Try again) keeps reporting the last answer, so the inbox row does not blink.
  const settledOnce = useRef(false);
  const shownKey = list.state === 'ready' ? `ready:${list.items.map((item) => item.id).join('|')}` : list.state;
  // Reported again only when what is shown changes, not on every render.
  useWhenSet(shownKey, () => {
    if (list.state === 'loading' && settledOnce.current) return;
    if (list.state !== 'loading') settledOnce.current = true;
    onShown?.(needsYouShown(list));
  });
  return (
    <section data-testid={testId} className="lt-stack" aria-labelledby="home-work-title">
      <h2 id="home-work-title" data-sr-only={quietTitle ? '' : undefined}>
        {t('Needs you')}
      </h2>
      <Body list={list} hidden={hidden} retry={retry} />
    </section>
  );
}

function Body({ list, hidden, retry }: { list: List; hidden: boolean; retry: () => void }) {
  const { t, Copy } = homeCopy.useCopy();
  // The partner bank is read beside the owners: until it says it holds nothing of theirs, the list is not complete.
  const partner = usePartnerWithdrawable();
  if (list.state === 'loading')
    return (
      <div data-testid="home-work__rows" aria-hidden="true">
        <Ghost shape="rows" count={2} />
      </div>
    );
  if (list.state === 'refused') {
    const unset = list.code === WORK_LIST_CAP_UNSET;
    const unwired = list.code === HOME_CONFIG_UNWIRED;
    return (
      <StateBlock
        kind="refused"
        title={t(unset ? 'Work cap unset' : unwired ? 'Work config unwired' : 'Work config failed')}
        body={t(unset ? 'Work cap unset body' : unwired ? 'Work config unwired body' : 'Work config failed body')}
        code={list.code}
        action={unset ? undefined : { label: t('Try again'), onClick: retry }}
      />
    );
  }
  const unwired = list.missing.filter((entry) => entry.state === 'unwired');
  const failed = list.missing.filter((entry) => entry.state === 'failed');
  // Each sentence carries its own language and direction (Copy): an English fallback on a right-to-left page keeps
  // its full stop and brackets where English puts them.
  const noneKey = list.missing.length === 0 && partner.state === 'none' ? 'Work nothing' : 'Work nothing so far';
  const names = (entries: typeof list.missing) => entries.map((entry) => t(SOURCE_NAME[entry.source])).join(', ');
  return (
    <>
      {list.items.length > 0 ? (
        <ul data-testid="home-work__rows" className="lt-rows">
          {rowsShown(list.items).map((item) => (
            <Row key={item.id} item={item} hidden={hidden} />
          ))}
        </ul>
      ) : (
        <p className="lt-hint" data-complete={list.missing.length === 0}>
          <Copy k={noneKey} />
        </p>
      )}
      {list.more > 0 ? (
        <p className="lt-hint">
          <Copy k="Work more" params={{ count: String(list.more) }} />
        </p>
      ) : null}
      {list.ordered ? null : list.items.length > 1 ? (
        <p className="lt-hint">
          <Copy k="Work order unset" />
        </p>
      ) : null}
      {unwired.length > 0 ? (
        <p className="lt-hint" data-missing="unwired">
          <Copy k="Work sources unwired" params={{ sources: names(unwired) }} />
        </p>
      ) : null}
      {failed.length > 0 ? (
        <p className="lt-hint" data-missing="failed">
          <Copy k="Work sources failed" params={{ sources: names(failed) }} />{' '}
          <Button tone="quiet" onClick={retry}>
            <Copy k="Try again" />
          </Button>
        </p>
      ) : null}
    </>
  );
}

function Row({ item, hidden }: { item: WorkItem; hidden: boolean }) {
  const { t, Copy } = homeCopy.useCopy();
  const { timeZone } = usePreferences();
  const known = titleOf(item.titleKey);
  const due = item.dueAt ? dayTime(item.dueAt, timeZone) : null;
  const severity = SEVERITY[item.severity];
  return (
    <li>
      <a
        data-testid="home-work__row"
        className="lt-row-link"
        data-span="row"
        href={item.link}
        data-kind={item.kind}
        data-severity={item.severity}
      >
        <span className="lt-lines">
          <span>
            <Copy k={known ?? KIND_TITLE[item.kind]} />
          </span>
          <span className="lt-hint">
            {due ? <Copy k="Work due" params={{ when: due }} /> : null}
            {item.ratio ? (
              <span>
                <Copy k="Work ratio" params={{ ratio: ratioPercent(item.ratio) }} />
              </span>
            ) : null}
            {item.amount ? <Amount value={`${fmtAmount(item.amount.value, { places: 18 })} ${item.amount.asset}`} hidden={hidden} /> : null}
            {item.reasonCode ? (
              <span className="lt-mono" dir="ltr">
                {item.reasonCode}
              </span>
            ) : null}
          </span>
        </span>
        <StatusTag status={severity.status} label={t(severity.label)} />
        <ChevronRight size={20} aria-hidden="true" />
      </a>
    </li>
  );
}
