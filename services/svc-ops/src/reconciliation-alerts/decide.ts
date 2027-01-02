import type { ReconciliationEvaluation } from '@intafaced/contracts/ledger-reconciliation';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { OPS_ALERT_NOTICE_OUTCOMES } from '@intafaced/contracts/ops-reconciliation-alerts';

export type NoticeOutcome = (typeof OPS_ALERT_NOTICE_OUTCOMES)[number];
type AssetEvidence = ReconciliationEvaluation['run']['assets'][number];

function assetFails(asset: AssetEvidence): boolean {
  if (asset.missing !== undefined) return true;
  if (asset.difference === 'unset') return false;
  const difference = parseAmount(asset.difference);
  if (difference === 0n) return false;
  if (asset.tolerance === 'unset') return true;
  const abs = difference < 0n ? -difference : difference;
  return abs > parseAmount(asset.tolerance);
}

function failingTargets(evaluation: ReconciliationEvaluation): Array<AssetEvidence | null> {
  if (evaluation.run.status !== 'FAIL') return [];
  const failing = evaluation.run.assets.filter(assetFails);
  return failing.length ? failing : [null];
}

export function repeatNotice(options: {
  repeatSeconds: number | null;
  lastNoticeAt: Date | null;
  now: Date;
  snoozed: boolean;
}): NoticeOutcome {
  if (options.repeatSeconds === null) return 'repeat_unset';
  if (options.lastNoticeAt && options.now.getTime() < options.lastNoticeAt.getTime() + options.repeatSeconds * 1000) return 'not_due';
  if (options.snoozed) return 'snoozed';
  return 'sent';
}

export type AlertTarget =
  { cause: 'fail'; asset: AssetEvidence | null } | { cause: 'error'; asset: null; errorCode: string; phase: string | null };

export function alertTargets(evaluation: ReconciliationEvaluation): AlertTarget[] {
  const { run } = evaluation;
  if (run.status === 'ERROR') {
    return [
      {
        cause: 'error',
        asset: null,
        errorCode: run.errorCode.status === 'set' ? run.errorCode.value : 'unset',
        phase: run.phase.status === 'set' ? run.phase.value : null,
      },
    ];
  }
  return failingTargets(evaluation).map((asset) => ({ cause: 'fail' as const, asset }));
}

export function sameFrozenFigures(frozen: AssetEvidence | null, now: AssetEvidence | null): boolean {
  if (!frozen || !now) return frozen === now;
  if (frozen.assetId !== now.assetId) return false;
  if (frozen.difference === 'unset' || now.difference === 'unset') {
    return (
      frozen.difference === now.difference &&
      frozen.observed === now.observed &&
      frozen.expected === now.expected &&
      frozen.missing === now.missing
    );
  }
  return parseAmount(frozen.difference) === parseAmount(now.difference);
}
