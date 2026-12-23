// First-launch setup, matching the PWA: logo, paste the setup link,
// manual fallback, one clear Connect. Keys are stored only on this
// device (iOS Keychain via the StarlogNative Keychain module).
import React, {useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';
import {
  Banner,
  Button,
  Card,
  Divider,
  Heading,
  Text,
  TextInput,
  VStack,
} from '@astryxdesign/react-native';
import {
  saveConfig,
  validateConfig,
  type StoredConfig,
} from './supabase';


// The PWA's one-tap setup link carries the same pair:
// https://starlog-journal.vercel.app?supabase_url=<url>&anon_key=<key>
// Accept it pasted whole, so setup here is the same paste as on the web.
function parseSetupLink(text: string): StoredConfig | null {
  const t = text.trim();
  if (!t.includes('supabase_url') || !t.includes('anon_key')) return null;
  try {
    const u = new URL(t);
    const url = u.searchParams.get('supabase_url');
    const anonKey = u.searchParams.get('anon_key');
    if (url && anonKey) return {url, anonKey};
  } catch {
    // Not a URL — fall through to the loose match below.
  }
  const url = /supabase_url=([^&\s]+)/.exec(t)?.[1];
  const anonKey = /anon_key=([^&\s]+)/.exec(t)?.[1];
  if (url && anonKey) {
    return {url: decodeURIComponent(url), anonKey: decodeURIComponent(anonKey)};
  }
  return null;
}

// First-launch setup. Keys are stored only on this device (iOS Keychain
// via the StarlogNative Keychain module) — never in the shipped app or this public repo.
export function SetupScreen({onDone}: {onDone: (cfg: StoredConfig) => void}) {
  const [link, setLink] = useState('');
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canConnect = url.trim().length > 0 && anonKey.trim().length > 0 && !busy;

  const applyPaste = (value: string) => {
    const parsed = parseSetupLink(value);
    if (parsed) {
      setUrl(parsed.url);
      setAnonKey(parsed.anonKey);
      setError('');
    }
    return parsed !== null;
  };

  const connect = async () => {
    setBusy(true);
    setError('');
    const cfg = {url: url.trim(), anonKey: anonKey.trim()};
    try {
      await validateConfig(cfg);
      await saveConfig(cfg);
      onDone(cfg);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.setupColumn}>
      <VStack gap={5} hAlign="center">
        <VStack gap={2} hAlign="center">
          <Image
            source={require('../assets/logo.png')}
            style={styles.logo}
            resizeMode="contain"
            accessibilityLabel="Starlog logo"
          />
          <Heading level={1}>Starlog</Heading>
          <Text type="body" color="secondary">
            A journal for focus and reflection.
          </Text>
        </VStack>
        <View style={styles.setupCard}>
          <Card>
            <VStack gap={3}>
              <Heading level={2}>Connect your Starlog</Heading>
              <TextInput
                type="url"
                label="Setup link"
                description="Paste the setup link from your agent — the same one as the web app."
                placeholder="https://starlog-journal.vercel.app?supabase_url=…"
                value={link}
                onChange={value => {
                  setLink(value);
                  applyPaste(value);
                }}
              />
              <Divider />
              <Text type="label" color="secondary">
                Or enter manually
              </Text>
              <TextInput
                type="url"
                label="Supabase URL"
                placeholder="https://your-project.supabase.co"
                value={url}
                onChange={value => {
                  if (!applyPaste(value)) setUrl(value);
                }}
              />
              <TextInput
                type="password"
                label="Anon key"
                description="The anon (publishable) key, never the service_role key."
                value={anonKey}
                onChange={setAnonKey}
              />
              {error ? <Banner status="error" title={error} /> : null}
              <Button
                label="Connect"
                variant="primary"
                size="lg"
                width="fill"
                isLoading={busy}
                isDisabled={!canConnect}
                onPress={() => {
                  if (canConnect) void connect();
                }}
              />
            </VStack>
          </Card>
        </View>
        <Text type="label" color="secondary">
          Your URL and key are stored only on this device.
        </Text>
      </VStack>
    </View>
  );
}


const styles = StyleSheet.create({
  logo: {width: 96, height: 96},
  setupColumn: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingTop: 48,
  },
  setupCard: {width: '100%'},
});
