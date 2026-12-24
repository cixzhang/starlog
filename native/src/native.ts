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
  sharedConfigStatus(): Promise<SharedConfigStatus>;
}

/** App-group diagnostics from StarlogNative (Settings > Widget). */
export interface SharedConfigStatus {
  appGroup: string;
  /** False when the app-group entitlement didn't survive signing. */
  containerAccessible: boolean;
  hasConfig: boolean;
  hasTenant: boolean;
  configHost: string | null;
}

export interface WidgetPublishResult {
  ok: boolean;
  at: string;
  error: string | null;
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

let lastPublish: WidgetPublishResult | null = null;

export function lastWidgetPublish(): WidgetPublishResult | null {
  return lastPublish;
}

/**
 * Publish config to the app group for the widget, then reload widget
 * timelines — awaited in that order, so a reload never races the write
 * and reads back an unconfigured suite. Failures are recorded for
 * Settings > Widget instead of swallowed: a missing app-group
 * entitlement (stripped at signing) must be visible, not a dead end.
 */
export async function publishSharedConfig(
  url: string,
  anonKey: string,
): Promise<WidgetPublishResult> {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  try {
    await requireNative().setSharedConfig(url, anonKey, timezone);
    await requireNative().reloadWidgets();
    lastPublish = {ok: true, at: new Date().toISOString(), error: null};
  } catch (e) {
    lastPublish = {
      ok: false,
      at: new Date().toISOString(),
      error: e instanceof Error ? e.message : String(e),
    };
  }
  return lastPublish;
}

export async function clearSharedConfig(): Promise<void> {
  try {
    await requireNative().clearSharedConfig();
    await requireNative().reloadWidgets();
  } catch {
    // Disconnect proceeds regardless; Settings status will show it.
  }
}

export function reloadWidgets(): void {
  native?.reloadWidgets().catch(() => {});
}

export async function widgetStatus(): Promise<{
  status: SharedConfigStatus | null;
  lastPublish: WidgetPublishResult | null;
  error: string | null;
}> {
  try {
    const status = await requireNative().sharedConfigStatus();
    return {status, lastPublish, error: null};
  } catch (e) {
    return {
      status: null,
      lastPublish,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
