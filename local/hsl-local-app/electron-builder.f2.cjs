const base = require('./electron-builder.config.cjs');
module.exports = {
  ...base,
  appId: 'com.highscoreleague.f2',
  extraMetadata: { ...base.extraMetadata, hslF2: true },
  asarUnpack: ['src/attempt/store.cjs'],
  publish: null,
};
