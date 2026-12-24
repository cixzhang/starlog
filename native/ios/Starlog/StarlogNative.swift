// StarlogNative: the app's own native module (bare React Native).
//
// Replaces the Expo modules the app used before the bare migration:
// - Secure items: iOS Keychain, byte-compatible with expo-secure-store's
//   defaults so existing installs keep their data: generic-password
//   items, service "app:no-auth", account and generic attributes both
//   the key's UTF-8 bytes, kSecAttrAccessibleWhenUnlocked on write.
// - Audio: one AVAudioPlayer for sound-score WAVs; playback category so
//   scores play with the silent switch on (expo-audio playsInSilentMode).
// - Shared config: Supabase URL + anon key + timezone into the app-group
//   defaults the widget reads; widget timeline reloads.
import AVFoundation
import Foundation
import React
import WidgetKit

@objc(StarlogNative)
final class StarlogNative: NSObject {
  private var player: AVAudioPlayer?

  static let appGroup = "group.com.cixzhang.starlog"

  // MARK: - Keychain (expo-secure-store compatible)

  private func keychainQuery(key: String) -> [String: Any] {
    let encodedKey = Data(key.utf8)
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "app:no-auth",
      kSecAttrGeneric as String: encodedKey,
      kSecAttrAccount as String: encodedKey,
    ]
  }

  @objc(getSecureItem:resolver:rejecter:)
  func getSecureItem(
    _ key: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    var query = keychainQuery(key: key)
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecReturnData as String] = kCFBooleanTrue
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    switch status {
    case errSecSuccess:
      if let data = item as? Data {
        resolve(String(data: data, encoding: .utf8))
      } else {
        resolve(nil)
      }
    case errSecItemNotFound:
      // Legacy expo-secure-store alias: service without the suffix.
      var legacy = keychainQuery(key: key)
      legacy[kSecAttrService as String] = "app"
      legacy[kSecMatchLimit as String] = kSecMatchLimitOne
      legacy[kSecReturnData as String] = kCFBooleanTrue
      var legacyItem: CFTypeRef?
      if SecItemCopyMatching(legacy as CFDictionary, &legacyItem) == errSecSuccess,
        let data = legacyItem as? Data
      {
        resolve(String(data: data, encoding: .utf8))
      } else {
        resolve(nil)
      }
    default:
      reject("keychain_get", "Keychain read failed (\(status))", nil)
    }
  }

  @objc(setSecureItem:value:resolver:rejecter:)
  func setSecureItem(
    _ key: String,
    value: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    var query = keychainQuery(key: key)
    query[kSecValueData as String] = Data(value.utf8)
    query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlocked
    var status = SecItemAdd(query as CFDictionary, nil)
    if status == errSecDuplicateItem {
      let update: [String: Any] = [
        kSecValueData as String: Data(value.utf8),
        kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlocked,
      ]
      status = SecItemUpdate(
        keychainQuery(key: key) as CFDictionary, update as CFDictionary)
    }
    if status == errSecSuccess {
      resolve(nil)
    } else {
      reject("keychain_set", "Keychain write failed (\(status))", nil)
    }
  }

  @objc(deleteSecureItem:resolver:rejecter:)
  func deleteSecureItem(
    _ key: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let status = SecItemDelete(keychainQuery(key: key) as CFDictionary)
    if status == errSecSuccess || status == errSecItemNotFound {
      resolve(nil)
    } else {
      reject("keychain_delete", "Keychain delete failed (\(status))", nil)
    }
  }

  // MARK: - Audio (sound scores)

  @objc(playAudio:resolver:rejecter:)
  func playAudio(
    _ uri: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let url = URL(string: uri), url.isFileURL else {
      reject("audio_uri", "Not a file URI: \(uri)", nil)
      return
    }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .default)
      try session.setActive(true)
      player?.stop()
      player = try AVAudioPlayer(contentsOf: url)
      player?.prepareToPlay()
      player?.play()
      resolve(nil)
    } catch {
      reject("audio_play", error.localizedDescription, error)
    }
  }

  @objc(pauseAudio:rejecter:)
  func pauseAudio(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    player?.pause()
    resolve(nil)
  }

  @objc(stopAudio:rejecter:)
  func stopAudio(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    player?.stop()
    player = nil
    resolve(nil)
  }

  // MARK: - Widget shared config

  /// The app-group container, or nil when the entitlement is absent.
  /// This is the definitive check: without
  /// com.apple.security.application-groups in the signed binary
  /// (e.g. stripped between the unsigned archive and export
  /// re-signing), UserDefaults(suiteName:) writes silently go
  /// nowhere and the widget reads an empty suite forever.
  private var sharedContainerURL: URL? {
    FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: Self.appGroup)
  }

  @objc(setSharedConfig:anonKey:timezone:resolver:rejecter:)
  func setSharedConfig(
    _ url: String,
    anonKey: String,
    timezone: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard sharedContainerURL != nil,
      let defaults = UserDefaults(suiteName: Self.appGroup)
    else {
      reject(
        "app_group_unavailable",
        "App group \(Self.appGroup) is not accessible; the entitlement "
          + "did not survive signing, so the widget cannot read config.",
        nil)
      return
    }
    defaults.set(url, forKey: "supabaseURL")
    defaults.set(anonKey, forKey: "supabaseAnonKey")
    defaults.set(timezone, forKey: "timezone")
    // Read back: a write that doesn't stick must not report success.
    guard defaults.string(forKey: "supabaseURL") == url,
      defaults.string(forKey: "supabaseAnonKey") == anonKey
    else {
      reject(
        "app_group_write_failed",
        "App-group config write did not read back.", nil)
      return
    }
    resolve(nil)
  }

  @objc(clearSharedConfig:rejecter:)
  func clearSharedConfig(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let defaults = UserDefaults(suiteName: Self.appGroup)
    defaults?.removeObject(forKey: "supabaseURL")
    defaults?.removeObject(forKey: "supabaseAnonKey")
    defaults?.removeObject(forKey: "timezone")
    defaults?.removeObject(forKey: "tenantId")
    resolve(nil)
  }

  @objc(sharedConfigStatus:rejecter:)
  func sharedConfigStatus(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let defaults = UserDefaults(suiteName: Self.appGroup)
    let url = defaults?.string(forKey: "supabaseURL") ?? ""
    let anonKey = defaults?.string(forKey: "supabaseAnonKey") ?? ""
    resolve([
      "appGroup": Self.appGroup,
      "containerAccessible": sharedContainerURL != nil,
      "hasConfig": !url.isEmpty && !anonKey.isEmpty,
      "hasTenant": !(defaults?.string(forKey: "tenantId") ?? "").isEmpty,
      // Host only; never surface the anon key in diagnostics.
      "configHost": URL(string: url)?.host ?? NSNull(),
    ] as [String: Any])
  }

  @objc(reloadWidgets:rejecter:)
  func reloadWidgets(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    WidgetCenter.shared.reloadAllTimelines()
    resolve(nil)
  }
}
