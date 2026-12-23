// The help centre's owner settings on the local stack (SP-help-centre-03), as a support lead sets them through Edge. The
// lead is the stack's founder A with the support desk staff scope on its own signed-in session; on a stack with no support
// staff yet it is appointed the first lead, which is the only appointment svc-support takes from someone who is not one.
import {
  SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION,
  SUPPORT_CONTACT_SET_ACTION,
  SUPPORT_HELP_CENTRE_SET_ACTION,
  SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION,
  SUPPORT_MACRO_SAVE_ACTION,
  SUPPORT_REQUEST_FIELD_DEFINE_ACTION,
  SUPPORT_REQUEST_FORM_DEFINE_ACTION,
  SUPPORT_RESPONSE_TARGETS_SAVE_ACTION,
  supportAttachmentSettingsSetPayloadHash,
  supportContactSetPayloadHash,
  supportHelpCentreSetPayloadHash,
  supportHelpCentreTranslationSetPayloadHash,
  supportMacroSavePayloadHash,
  supportRequestFieldDefinePayloadHash,
  supportRequestFormDefinePayloadHash,
  supportResponseTargetsSavePayloadHash,
} from '@intafaced/contracts/support-settings-approval';

let gates;
let ctx;
let pair;

async function founders() {
  gates ??= await import('../../../../tooling/scripts/local-test-gates.mjs');
  ctx ??= await gates.makeContext({ log: () => {} });
  pair ??= await gates.approverSessions(ctx);
  return { gates, ctx, pair };
}

const SETTINGS_APPROVAL = {
  setContactChannels: { actionType: SUPPORT_CONTACT_SET_ACTION, hash: supportContactSetPayloadHash },
  setAttachmentSettings: { actionType: SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION, hash: supportAttachmentSettingsSetPayloadHash },
  setHelpCentre: { actionType: SUPPORT_HELP_CENTRE_SET_ACTION, hash: supportHelpCentreSetPayloadHash },
  setHelpCentreTranslation: {
    actionType: SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION,
    hash: supportHelpCentreTranslationSetPayloadHash,
  },
  defineRequestField: { actionType: SUPPORT_REQUEST_FIELD_DEFINE_ACTION, hash: supportRequestFieldDefinePayloadHash },
  defineRequestForm: { actionType: SUPPORT_REQUEST_FORM_DEFINE_ACTION, hash: supportRequestFormDefinePayloadHash },
  responseTargetsSave: { actionType: SUPPORT_RESPONSE_TARGETS_SAVE_ACTION, hash: supportResponseTargetsSavePayloadHash },
  macroSave: { actionType: SUPPORT_MACRO_SAVE_ACTION, hash: supportMacroSavePayloadHash },
};

/** Dual-control approval for one svc-support desk settings mutation: founder A proposes, founder B approves. */
async function approveSetting(procedure, input) {
  const entry = SETTINGS_APPROVAL[procedure];
  if (!entry || !input || typeof input !== 'object' || 'approvalId' in input) return input;
  const { gates, ctx, pair } = await founders();
  const payloadHash = entry.hash(input);
  const proposal = {
    actionType: entry.actionType,
    targetService: 'svc-support',
    targetId: entry.actionType,
    expectedVersion: '1',
    payloadHash,
    policyVersion: gates.MARKERS.policyVersion,
  };
  const proposed = data(
    await ctx.edge.mutate('identity', 'actionApproval.propose', proposal, await pair.a.approvalToken()),
    'actionApproval.propose',
  );
  const approved = data(
    await ctx.edge.mutate(
      'identity',
      'actionApproval.approve',
      { approvalId: proposed.approvalId, expectedPayloadHash: payloadHash },
      await pair.b.approvalToken(),
    ),
    'actionApproval.approve',
  );
  if (approved.status !== 'APPROVED') throw new Error(`approval ${proposed.approvalId} is ${approved.status}`);
  return { ...input, approvalId: proposed.approvalId, operationId: proposed.operationId };
}

const data = (res, what) => {
  const row = res.json?.result?.data;
  if (row === undefined) throw new Error(`${what} refused (${res.status}): ${res.text.slice(0, 300)}`);
  return row;
};

/** A token for founder A as a support lead. */
async function leadToken() {
  const { ctx, pair } = await founders();
  const token = await pair.a.supportOpsToken();
  const staff = data(await ctx.edge.query('support', 'staffList', undefined, token), 'staffList');
  const me = staff.find((member) => member.userId === pair.a.op.userId);
  if (me?.role === 'lead') return token;
  if (staff.length > 0)
    throw new Error(`founder A is not a support lead and this stack already has staff (${staff.length}); a lead must appoint it`);
  data(
    await ctx.edge.mutate(
      'support',
      'staffAppoint',
      { userId: pair.a.op.userId, role: 'lead', idempotencyKey: `journey:support-lead:${pair.a.op.userId}` },
      token,
    ),
    'staffAppoint',
  );
  return token;
}

/** The desk group with this name, made by the support lead when the desk has none (the TEST fraud-report route). */
export async function ensureDeskGroup(name) {
  const { ctx } = await founders();
  const token = await leadToken();
  const groups = data(await ctx.edge.query('support', 'groupsList', undefined, token), 'groupsList');
  return (
    groups.find((group) => group.name === name) ??
    data(await ctx.edge.mutate('support', 'groupsSave', { name, idempotencyKey: `group:${name}` }, token), 'groupsSave')
  );
}

// The desk tokens, kept per worker for four minutes of their five-minute life (local-test-gates.mjs mints them for 300
// seconds), so a journey that runs longer gets a fresh one rather than a 401. A refused mint is not kept, so the next call
// tries again.
const TOKEN_KEEP_MS = 240_000;
function kept(mint) {
  let held;
  return () => {
    if (!held || Date.now() - held.at > TOKEN_KEEP_MS) {
      const entry = { at: Date.now(), token: mint() };
      entry.token = entry.token.catch((error) => {
        if (held === entry) held = undefined;
        return Promise.reject(error);
      });
      held = entry;
    }
    return held.token;
  };
}
const deskLeadToken = kept(leadToken);
const agentToken = kept(appointAgent);

/** A token for founder B as a support agent, appointed by the lead (founder A) the first time. */
async function appointAgent() {
  const { ctx, pair } = await founders();
  const lead = await deskLeadToken();
  const token = await pair.b.supportOpsToken();
  const staff = data(await ctx.edge.query('support', 'staffList', undefined, lead), 'staffList');
  if (!staff.some((member) => member.userId === pair.b.op.userId))
    data(
      await ctx.edge.mutate(
        'support',
        'staffAppoint',
        { userId: pair.b.op.userId, role: 'agent', idempotencyKey: `journey:support-agent:${pair.b.op.userId}` },
        lead,
      ),
      'staffAppoint',
    );
  return token;
}

/**
 * One support desk call through Edge as the lead (founder A, 'lead') or the agent (founder B, 'agent'), answered as it came
 * back ({ status, json, text }), so a step can read a refusal as well as a success.
 */
export async function asDesk(who, kind, procedure, input) {
  const { ctx } = await founders();
  const token = who === 'lead' ? await deskLeadToken() : await agentToken();
  if (kind === 'query') return ctx.edge.query('support', procedure, input, token);
  const payload = who === 'lead' ? await approveSetting(procedure, input) : input;
  return ctx.edge.mutate('support', procedure, payload, token);
}

/** A desk call as the lead that must be answered: its data, or an error naming the refusal. */
export async function leadAnswers(kind, procedure, input) {
  return data(await asDesk('lead', kind, procedure, input), procedure);
}

/** A desk call as the lead that must be refused: the reply's text, which holds its typed code. Answered, it throws. */
export async function leadRefused(kind, procedure, input) {
  const res = await asDesk('lead', kind, procedure, input);
  if (res.json?.result?.data !== undefined) throw new Error(`${procedure} was not refused: ${res.text.slice(0, 300)}`);
  return res.text;
}

/** The user ids of the lead (founder A) and the agent (founder B). */
export async function deskPeople() {
  const { pair } = await founders();
  return { lead: pair.a.op.userId, agent: pair.b.op.userId };
}

/**
 * Waits, if needed, until the guest request limit's current window has `headroomMs` left. svc-support counts a guest
 * address's requests in fixed windows (floor(now / SUPPORT_GUEST_RATE_WINDOW_SECONDS)), so sends that straddle a window
 * edge start a fresh count and the send that should be refused is taken.
 * Waits at most `headroomMs` and a few seconds, which a step adds to its own timeout before it calls this.
 */
export async function clearOfGuestWindowEdge(headroomMs = 120_000) {
  const { readFileSync } = await import('node:fs');
  const raw = JSON.parse(readFileSync(new URL('../../../../tooling/profiles/test-owner-values/support.json', import.meta.url), 'utf8'));
  const windowMs = Number(raw.values.SUPPORT_GUEST_RATE_WINDOW_SECONDS.value) * 1000;
  if (!(windowMs > headroomMs)) throw new Error(`the TEST guest window (${windowMs} ms) leaves no ${headroomMs} ms of headroom`);
  const left = () => windowMs - (Date.now() % windowMs);
  if (left() >= headroomMs) return;
  // The event waited on is the window's edge: polled, so the wait ends the moment a fresh window has begun.
  const { expect } = await import('./journey.mjs');
  await expect.poll(left, { timeout: headroomMs + 5_000, intervals: [1_000] }).toBeGreaterThanOrEqual(headroomMs);
}

/** A desk call that must succeed: its data, or an error naming the procedure and the refusal. */
export async function deskData(who, kind, procedure, input) {
  const res = await asDesk(who, kind, procedure, input);
  if (res.json?.result?.data === undefined) throw new Error(`${procedure} refused (${res.status}): ${res.text.slice(0, 300)}`);
  return res.json.result.data;
}
