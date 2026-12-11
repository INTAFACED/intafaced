import { createSbeCodec, loadJavaSbeCodec, type JavaSbeCodec, type SbeCodec } from '@intafaced/sbe-codec';

export const WS_SBE_UNLINKED = 'ws.sbe_unlinked';

export function serviceSbeCodec(
  pinned: string | undefined,
  deps: { readonly load?: () => JavaSbeCodec | null; readonly create?: typeof createSbeCodec } = {},
): SbeCodec {
  const load = deps.load ?? loadJavaSbeCodec;
  const create = deps.create ?? createSbeCodec;
  const java = pinned !== undefined && pinned.trim().length > 0 ? load() : null;
  return create({ java });
}
