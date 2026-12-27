import type { CapacitorConfig } from '@capacitor/cli';
import { nativeApp } from './scripts/native-app.cjs';

const config: CapacitorConfig = {
  ...nativeApp(),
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
