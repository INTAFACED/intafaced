import { createHash } from 'node:crypto';

const data = (res, what) => {
  const row = res.json?.result?.data;
  if (!row) throw new Error(`${what} refused (${res.status}): ${res.text.slice(0, 300)}`);
  return row;
};

export function noticePayloadHash(row) {
  const status = row.statusFields;
  const withStatus = status && (status.impact || status.components.length > 0 || status.parentId || status.resolves) ? { status } : {};
  const [asset, network, phase] = [row.asset ?? null, row.network ?? null, row.phase ?? null];
  const withScope = asset !== null || phase !== null ? { scope: { asset, network, phase } } : {};
  const withChangelog = row.changelog ? { changelog: row.changelog } : {};
  const withCategory = row.category ? { category: row.category } : {};
  const withAudience = row.audience && row.audience !== 'everyone' ? { audience: row.audience } : {};
  const withEffective = row.kind === 'fee_change' ? { effectiveAt: row.startsAt ?? null } : {};
  const translations = Object.entries(row.translations ?? {})
    .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    .map(([language, text]) => [language, { title: text.title, body: text.body }]);
  const withTranslations = translations.length ? { translations } : {};
  return `sha256:${createHash('sha256')
    .update(
      JSON.stringify({
        id: row.id,
        kind: row.kind,
        title: row.title,
        body: row.body,
        version: row.version,
        ...withStatus,
        ...withScope,
        ...withChangelog,
        ...withCategory,
        ...withAudience,
        ...withTranslations,
        ...withEffective,
      }),
    )
    .digest('hex')}`;
}

export async function publishWithApproval({ edge, pair, policyVersion }, row, publishKey) {
  const proposal = {
    actionType: 'notify.notice.publish',
    targetService: 'svc-notify',
    targetId: row.id,
    expectedVersion: String(row.version),
    payloadHash: noticePayloadHash(row),
    policyVersion,
  };
  const proposed = data(
    await edge.mutate('identity', 'actionApproval.propose', proposal, await pair.a.approvalToken()),
    'actionApproval.propose',
  );
  const approved = data(
    await edge.mutate(
      'identity',
      'actionApproval.approve',
      { approvalId: proposed.approvalId, expectedPayloadHash: proposal.payloadHash },
      await pair.b.approvalToken(),
    ),
    'actionApproval.approve',
  );
  if (approved.status !== 'APPROVED') throw new Error(`approval ${proposed.approvalId} is ${approved.status}`);
  const res = await edge.mutate(
    'notify',
    'notify.publishNotice',
    { id: row.id, clientRequestId: publishKey(proposed.approvalId), approvalId: proposed.approvalId, operationId: proposed.operationId },
    await pair.a.tradeOpsToken(),
  );
  return data(res, 'notify.publishNotice');
}
