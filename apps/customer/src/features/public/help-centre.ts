import { SUPPORT_HELP_CENTRE_OFF, type SupportHelpCentre } from '@intafaced/contracts/support-help-centre';
import { SUPPORT_HELP_CENTRE } from '@intafaced/contracts/support-desk-settings-procedures';
import type { ApiResult } from '../../shared/api';
import { useResource, type Resource } from '../../shared/resource';
import { useApi } from '../session';

export function helpCentreSwitchedOff(read: Resource<SupportHelpCentre>, answers?: ApiResult<unknown> | null): boolean {
  if (answers && !answers.ok && answers.message === SUPPORT_HELP_CENTRE_OFF) return true;
  return read.status === 'ready' && read.data.published === false;
}

export function useHelpCentre(): Resource<SupportHelpCentre> {
  const api = useApi();
  return useResource((signal) => api.call(SUPPORT_HELP_CENTRE, undefined, { signal }), 'help-centre').resource;
}
