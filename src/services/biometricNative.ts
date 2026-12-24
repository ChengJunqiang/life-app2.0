import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { BiometricVault } from './biometrics';

interface LifeBiometrics extends BiometricVault {
  addListener(event: 'foreground', listener: (data: { elapsedMs: number }) => void): Promise<PluginListenerHandle>;
  reveal(): Promise<void>;
}

export const nativeBiometrics = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LifeBiometrics')
  ? registerPlugin<LifeBiometrics>('LifeBiometrics') : null;
