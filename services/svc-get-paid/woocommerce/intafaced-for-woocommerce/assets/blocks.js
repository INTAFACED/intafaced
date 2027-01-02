(function () {
  const settings = window.wc.wcSettings.getSetting('intafaced_data', {});
  const content = window.wp.element.createElement('p', null, settings.description);
  window.wc.wcBlocksRegistry.registerPaymentMethod({
    name: 'intafaced',
    label: settings.title,
    ariaLabel: settings.title,
    content,
    edit: content,
    canMakePayment: () => true,
    supports: { features: settings.supports },
  });
})();
