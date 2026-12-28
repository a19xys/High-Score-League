const config = require('../local/hsl-local-app/electron-builder.config.cjs');
const { env } = require('./platform.cjs');
module.exports = {
  ...config,
  appId: 'com.highscoreleague.launcher.qa',
  productName: 'High Score League QA',
  publish: null,
  extraMetadata: {
    hslProduct: {
      schemaVersion: 1,
      hslOrigin: 'http://localhost:36643',
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      supabasePublishableKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    },
  },
};
