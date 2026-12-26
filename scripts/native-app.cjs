const fs = require('fs');
const path = require('path');

function readMode(html) {
  const match = html.match(/<html\b[^>]*\bdata-life-mode="([^"]+)"/i);
  return match && match[1];
}

// A separate cap copy may not inherit the environment used to build dist.
// Vite's default "production" build still uses DEV settings in Life.
function nativeApp(root = path.resolve(__dirname, '..'), env = process.env) {
  const index = path.join(root, 'dist/index.html');
  const html = !env.LIFE_LIVE_MODE && fs.existsSync(index) ? fs.readFileSync(index, 'utf8') : '';
  const mode = env.LIFE_LIVE_MODE || readMode(html) || env.LIFE_APP_ENV;
  const app = mode === 'prod'
    ? { appId: 'com.life.mobile', appName: 'Life' }
    : { appId: 'com.life.mobile.dev', appName: 'Life Dev' };
  // Only allow a mixed-content WebView for the matching, path-restricted cloud policy.
  const policy = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="(connect-src [^"]+)"/i)?.[1];
  const apiPath = mode === 'prod' ? '/life/' : '/life-api-test/life/';
  if (policy?.replace(/&#39;/g, "'") === `connect-src 'self' http://123.56.173.230${apiPath}`) {
    return { ...app, android: { allowMixedContent: true } };
  }
  return app;
}

module.exports = { nativeApp, readMode };

// Android reads the copied Capacitor config directly. Xcode uses build settings.
if (require.main === module && process.env.CAPACITOR_PLATFORM_NAME === 'ios') {
  const { appId, appName } = JSON.parse(process.env.CAPACITOR_CONFIG);
  const output = path.join(process.env.CAPACITOR_ROOT_DIR, 'ios/App/NativeApp.generated.xcconfig');
  fs.writeFileSync(output, `LIFE_DISPLAY_NAME = ${appName}\nLIFE_BUNDLE_ID = ${appId}\n`);
}
