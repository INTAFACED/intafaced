/** The plugin for WooCommerce, as it lies in the repository. Loaded only when somebody asks for it. */
const ROOT = '/services/svc-get-paid/woocommerce/';
const files = import.meta.glob<string>('../../../../../../../services/svc-get-paid/woocommerce/intafaced-for-woocommerce/**/*.{php,js}', {
  query: '?raw',
  import: 'default',
  eager: true,
});
/** By the name that each has in the folder a shop puts it in: `intafaced-for-woocommerce/uninstall.php`. */
export const pluginFiles = Object.entries(files)
  .map(([at, text]) => [at.slice(at.indexOf(ROOT) + ROOT.length), text] as const)
  .sort(([a], [b]) => (a < b ? -1 : 1));
