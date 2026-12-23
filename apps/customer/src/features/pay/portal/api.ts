import type { ApiClient } from '../../../shared/api';
import { coreApi } from './api-core';
import { portalTools } from './api-tools';

export function createPortalApi(api: ApiClient, userId: string | null) {
  return coreApi(portalTools(api, userId));
}
