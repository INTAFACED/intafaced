import type { ProviderTermsRefusalCode } from '@intafaced/contracts/pay-provider-terms-procedures';
import { PayDomainError } from '../namespaces/trpc-domain-error.js';

export class ProviderTermsError extends PayDomainError<ProviderTermsRefusalCode> {}
