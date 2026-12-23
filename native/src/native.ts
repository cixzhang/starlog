// Starlog's own native module (ios/Starlog/StarlogNative.swift), the
// bare-RN replacement for the Expo modules this app used:
//
// - Secure items: iOS Keychain, byte-compatible with expo-secure-store's
//   default naming (service "app:no-auth", account = key), so existing
//   installs keep their stored Supabase config and preferences.
// - Audio: one AVAudioPlayer for sound-score WAVs, playback category
//   (plays in silent mode).
// - Shared config: writes Supabase URL + anon key + timezone into the
//   app-group defaults the widget reads, and reloads widget timelines.
import {NativeModules} from 'react-native';

interface StarlogNativeModule {
  getSecureItem(key: string): Promise<string | null>;
  setSecureItem(key: string, value: string): Promise<void>;
  deleteSecureItem(key: string): Promise<void>;
  playAudio(uri: string): Promise<void>;
  pauseAudio(): Promise<void>;
  stopAudio(): Promise<void>;
  setSharedConfig(
    url: string,
    anonKey: string,
    timezone: string,
  ): Promise<void>;
  clearSharedConfig(): Promise<void>;
  reloadWidgets(): Promise<void>;
}

const native = NativeModules.StarlogNative as
  | StarlogNativeModule
  | undefined;

function requireNative(): StarlogNativeModule {
  if (!native) {
    throw new Error('StarlogNative module is not linked in this binary.');
  }
  return native;
}

export const SecureStore = {
  getItemAsync: (key: string) => requireNative().getSecureItem(key),
  setItemAsync: (key: string, value: string) =>
    requireNative().setSecureItem(key, value),
  deleteItemAsync: (key: string) => requireNative().deleteSecureItem(key),
};

export const ScoreAudio = {
  play: (uri: string) => requireNative().playAudio(uri),
  pause: () => requireNative().pauseAudio(),
  stop: () => requireNative().stopAudio(),
};

/** Publish config to the app group for the widget; best-effort. */
export function publishSharedConfig(url: string, anonKey: string): void {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  native?.setSharedConfig(url, anonKey, timezone).catch(() => {});
  native?.reloadWidgets().catch(() => {});
}

export function clearSharedConfig(): void {
  native?.clearSharedConfig().catch(() => {});
  native?.reloadWidgets().catch(() => {});
}

export function reloadWidgets(): void {
  native?.reloadWidgets().catch(() => {});
}
