import { createHash } from 'node:crypto';
import type { SupportAttachmentSettingsSetInput } from './support-attachments.js';
import type { SupportContactSetInput } from './support-contact.js';
import type { SupportFieldDefineInput, SupportFormDefineInput } from './support-forms.js';
import type { SupportHelpCentreSetInput, SupportHelpCentreTranslationSetInput } from './support-help-centre.js';
import type { SupportMacroSaveInput } from './support-macros.js';

/**
 * Action types and payload hashes for svc-support's desk settings dual control.
 *
 * SERVER-ONLY: uses `node:crypto`, so it is its own entry point (`@intafaced/contracts/support-settings-approval`)
 * and never re-exported from the browser-safe root. Every proposer (admin BFF, journey helpers) and consumer
 * (`svc-support`) hashes a change through the same function, so an approval for one change can never carry another.
 */

export const SUPPORT_CONTACT_SET_ACTION = 'support.contact.set' as const;
export const SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION = 'support.attachment_settings.set' as const;
export const SUPPORT_HELP_CENTRE_SET_ACTION = 'support.help_centre.set' as const;
export const SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION = 'support.help_centre.translation.set' as const;
export const SUPPORT_REQUEST_FIELD_DEFINE_ACTION = 'support.request_field.define' as const;
export const SUPPORT_REQUEST_FORM_DEFINE_ACTION = 'support.request_form.define' as const;
export const SUPPORT_RESPONSE_TARGETS_SAVE_ACTION = 'support.response_targets.save' as const;
export const SUPPORT_MACRO_SAVE_ACTION = 'support.macro.save' as const;

const stable = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b, 'en')))
      : v,
  );

function payloadHash(actionType: string, fields: Record<string, string>): string {
  const payload = JSON.stringify({ actionType, ...fields });
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

const optionalField = (value: unknown): string => (value === undefined ? 'unchanged' : stable(value));

export function supportContactSetPayloadHash(
  input: Pick<SupportContactSetInput, 'email' | 'phone' | 'chatHours' | 'expectedRevision' | 'reason'>,
): string {
  return payloadHash(SUPPORT_CONTACT_SET_ACTION, {
    email: optionalField(input.email === undefined || input.email === null ? input.email : input.email.trim()),
    phone: optionalField(input.phone === undefined || input.phone === null ? input.phone : input.phone.trim()),
    chatHours: optionalField(input.chatHours === undefined || input.chatHours === null ? input.chatHours : input.chatHours.trim()),
    expectedRevision: String(input.expectedRevision),
    reason: input.reason.trim(),
  });
}

export function supportAttachmentSettingsSetPayloadHash(
  input: Pick<SupportAttachmentSettingsSetInput, 'maxBytes' | 'allowedTypes' | 'maxCount' | 'expectedRevision' | 'reason'>,
): string {
  return payloadHash(SUPPORT_ATTACHMENT_SETTINGS_SET_ACTION, {
    maxBytes: optionalField(input.maxBytes),
    allowedTypes: optionalField(input.allowedTypes),
    maxCount: optionalField(input.maxCount),
    expectedRevision: String(input.expectedRevision),
    reason: input.reason.trim(),
  });
}

export function supportHelpCentreSetPayloadHash(
  input: Pick<
    SupportHelpCentreSetInput,
    'name' | 'address' | 'defaultLanguage' | 'languages' | 'setupMode' | 'theme' | 'published' | 'expectedRevision' | 'reason'
  >,
): string {
  return payloadHash(SUPPORT_HELP_CENTRE_SET_ACTION, {
    name: optionalField(input.name === undefined || input.name === null ? input.name : input.name.trim()),
    address: optionalField(input.address === undefined || input.address === null ? input.address : input.address.trim()),
    defaultLanguage: optionalField(
      input.defaultLanguage === undefined || input.defaultLanguage === null ? input.defaultLanguage : input.defaultLanguage.trim(),
    ),
    languages: optionalField(
      input.languages === undefined || input.languages === null ? input.languages : input.languages.map((l) => l.trim()),
    ),
    setupMode: optionalField(input.setupMode),
    theme: optionalField(input.theme),
    published: optionalField(input.published),
    expectedRevision: String(input.expectedRevision),
    reason: input.reason.trim(),
  });
}

export function supportHelpCentreTranslationSetPayloadHash(
  input: Pick<SupportHelpCentreTranslationSetInput, 'articleId' | 'version' | 'language' | 'state' | 'clientRequestId' | 'reason'>,
): string {
  return payloadHash(SUPPORT_HELP_CENTRE_TRANSLATION_SET_ACTION, {
    articleId: input.articleId.trim(),
    version: String(input.version),
    language: input.language.trim(),
    state: input.state,
    clientRequestId: input.clientRequestId.trim(),
    reason: input.reason.trim(),
  });
}

export function supportRequestFieldDefinePayloadHash(
  input: Pick<SupportFieldDefineInput, 'id' | 'label' | 'kind' | 'options' | 'parent' | 'retired' | 'expectedRevision' | 'reason'>,
): string {
  return payloadHash(SUPPORT_REQUEST_FIELD_DEFINE_ACTION, {
    id: input.id,
    label: input.label.trim(),
    kind: input.kind,
    options: optionalField(input.options?.map((o) => ({ value: o.value, label: o.label.trim() }))),
    parent: optionalField(input.parent),
    retired: optionalField(input.retired),
    expectedRevision: String(input.expectedRevision),
    reason: input.reason.trim(),
  });
}

export function supportRequestFormDefinePayloadHash(
  input: Pick<SupportFormDefineInput, 'id' | 'name' | 'fields' | 'retired' | 'expectedRevision' | 'reason'>,
): string {
  return payloadHash(SUPPORT_REQUEST_FORM_DEFINE_ACTION, {
    id: input.id,
    name: input.name.trim(),
    fields: stable(input.fields),
    retired: optionalField(input.retired),
    expectedRevision: String(input.expectedRevision),
    reason: input.reason.trim(),
  });
}

export function supportResponseTargetsSavePayloadHash(input: {
  readonly firstReplyMinutes?: number | null;
  readonly active?: boolean;
  readonly expectedRevision: number;
  readonly reason: string;
}): string {
  return payloadHash(SUPPORT_RESPONSE_TARGETS_SAVE_ACTION, {
    firstReplyMinutes: optionalField(input.firstReplyMinutes),
    active: optionalField(input.active),
    expectedRevision: String(input.expectedRevision),
    reason: input.reason.trim(),
  });
}

export function supportMacroSavePayloadHash(
  input: Pick<SupportMacroSaveInput, 'macroId' | 'title' | 'shortcode' | 'folder' | 'body' | 'expectedRevision' | 'reason'>,
): string {
  return payloadHash(SUPPORT_MACRO_SAVE_ACTION, {
    macroId: input.macroId ?? 'new',
    title: input.title.trim(),
    shortcode: input.shortcode.trim(),
    folder: stable(input.folder === null ? null : input.folder.trim()),
    body: input.body,
    expectedRevision: String(input.expectedRevision),
    reason: input.reason.trim(),
  });
}
