import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.life.mobile',
  appName: 'Life',
  // Native bridge arguments and responses can contain the session token.
  loggingBehavior: 'none',
  webDir: 'dist',
  ios: {
    zoomEnabled: true,
  },
  server: {
    hostname: 'localhost',
    iosScheme: 'capacitor',
    androidScheme: 'https',
    cleartext: false,
  },
};

export default config;
