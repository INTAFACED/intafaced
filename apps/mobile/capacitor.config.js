const base = require('./capacitor.config.json');
const { stagedOrigin } = require('./scripts/native-origin.cjs');

module.exports = {
  ...base,
  server: {
    url: stagedOrigin(process.cwd()),
    cleartext: false,
    errorPath: 'native-unavailable.html',
  },
};
