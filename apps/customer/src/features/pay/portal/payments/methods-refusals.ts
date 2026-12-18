import { registerRefusals } from '../refusal';
import { methodsCopy } from './methods-copy';

registerRefusals({
  'pay.checkout_methods_stale': () => methodsCopy.t('rStale'),
  'pay.checkout_methods_interactive_only': () => methodsCopy.t('rInteractive'),
  'pay.checkout_method_rule_inverted': () => methodsCopy.t('rInverted'),
});
