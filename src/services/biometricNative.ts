import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { BiometricVault } from './biometrics';

interface LifeBiometrics extends BiometricVault {
  addListener(event: 'foreground', listener: (data: { elapsedMs: number }) => void): Promise<PluginListenerHandle>;
  reveal(): Promise<void>;
  openSettings(): Promise<void>;
}

export const nativeBiometrics = Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LifeBiometrics')
  ? registerPlugin<LifeBiometrics>('LifeBiometrics') : null;

export const openBiometricSettings = nativeBiometrics && Capacitor.getPlatform() === 'android'
  ? () => nativeBiometrics.openSettings() : undefined;
