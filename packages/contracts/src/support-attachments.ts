import { z } from 'zod';
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

export function supportAttachmentTypeProblem(value: string): string | null {
  return MEDIA_TYPE.test(value) ? null : 'not_a_media_type';
}

const mediaType = z.string().refine((value) => supportAttachmentTypeProblem(value) === null, {
  message: 'support.attachment_settings_invalid',
});
