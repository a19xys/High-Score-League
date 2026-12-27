const base = require('../local/hsl-local-app/electron-builder.config.cjs');
module.exports = {
  ...base,
  appId: 'com.highscoreleague.lab',
  extraMetadata: { ...base.extraMetadata, main: 'gui/attempt-main.js' },
  directories: { output: 'dist/lab' },
  files: [
    ...base.files.filter((f) => f !== '!src/attempt{,/**/*}'),
    { from: __dirname + '/desktop', to: 'gui', filter: ['**/*'] },
  ],
  asarUnpack: ['src/attempt/store.cjs'],
  publish: null,
};
