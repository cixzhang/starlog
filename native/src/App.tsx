import React, {useCallback, useEffect, useState} from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  Banner,
  Button,
  Card,
  Divider,
  Heading,
  HStack,
  Text,
  TextArea,
  TextInput,
  VStack,
  useAstryx,
} from '@astryxdesign/react-native';
import {
  clearConfig,
  fetchRecentEntries,
  fetchTodaysPrompt,
  loadConfig,
  saveConfig,
  saveTodaysEntry,
  validateConfig,
  type Entry,
  type StoredConfig,
} from './supabase';

// iPhone Duo: folded outer display is phone-width; unfolded inner display is
// tablet-width. 700pt is the two-pane breakpoint (list + composer/detail).
const WIDE_BREAKPOINT = 700;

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
// via expo-secure-store) — never in the shipped app or this public repo.
function SetupScreen({onDone}: {onDone: (cfg: StoredConfig) => void}) {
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

function PromptCard({prompt}: {prompt: string}) {
  return (
    <Card>
      <VStack gap={2}>
        <Text type="label">Today's prompt</Text>
        <Heading level={2}>{prompt}</Heading>
      </VStack>
    </Card>
  );
}

function Composer({onSave, note}: {onSave: (body: string) => void; note: string}) {
  const [draft, setDraft] = useState('');
  const canSave = draft.trim().length > 0;
  return (
    <Card>
      <VStack gap={3}>
        <TextArea
          label="Today's entry"
          placeholder="Write a few lines…"
          value={draft}
          onChange={setDraft}
          rows={6}
        />
        <HStack gap={2}>
          <Button
            label="Save entry"
            onPress={() => {
              if (!canSave) return;
              onSave(draft.trim());
              setDraft('');
            }}
          />
          <Button label="Clear" onPress={() => setDraft('')} />
        </HStack>
        <Text type="label">{note}</Text>
      </VStack>
    </Card>
  );
}

function EntryRow({
  entry,
  selected,
  onSelect,
}: {
  entry: Entry;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <Pressable onPress={onSelect} accessibilityRole="button">
      <Card>
        <VStack gap={1}>
          <HStack gap={2}>
            <Text type="label">{entry.date}</Text>
            {selected ? <Text type="label">· open</Text> : null}
          </HStack>
          <Text type="body">{entry.body}</Text>
        </VStack>
      </Card>
    </Pressable>
  );
}

function EntryDetail({entry}: {entry: Entry}) {
  return (
    <Card>
      <VStack gap={2}>
        <Text type="label">{entry.date}</Text>
        {entry.prompt ? <Heading level={3}>{entry.prompt}</Heading> : null}
        <Divider />
        <Text type="body">{entry.body}</Text>
      </VStack>
    </Card>
  );
}

export function App() {
  const {width} = useWindowDimensions();
  const {tokens} = useAstryx();
  const wide = width >= WIDE_BREAKPOINT;
  const [config, setConfig] = useState<StoredConfig | null | undefined>(undefined);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');
  const [note, setNote] = useState('Saving writes to your Starlog.');
  const selected = entries.find(e => e.id === selectedId) ?? entries[0];

  useEffect(() => {
    loadConfig()
      .then(setConfig)
      .catch(() => setConfig(null));
  }, []);

  const refresh = useCallback(async (cfg: StoredConfig) => {
    const [p, recent] = await Promise.all([
      fetchTodaysPrompt(cfg),
      fetchRecentEntries(cfg),
    ]);
    setPrompt(p);
    setEntries(recent);
    setSelectedId(recent[0]?.id ?? null);
  }, []);

  useEffect(() => {
    if (!config) return;
    refresh(config).catch(() =>
      setNote('Could not reach Starlog — check connection or reset setup.'),
    );
  }, [config, refresh]);

  const save = (body: string) => {
    if (!config) return;
    const entry: Entry = {
      id: `local-${Date.now()}`,
      date: 'Today',
      prompt,
      body,
    };
    setEntries(prev => [entry, ...prev]);
    setSelectedId(entry.id);
    saveTodaysEntry(config, body)
      .then(() => refresh(config))
      .then(() => setNote('Saved to Starlog.'))
      .catch(() =>
        setNote('Save to Starlog failed (RLS?) — text kept on screen only.'),
      );
  };

  const reset = async () => {
    await clearConfig();
    setEntries([]);
    setPrompt('');
    setConfig(null);
  };

  const list = (
    <VStack gap={3}>
      <Heading level={2}>Recent entries</Heading>
      {entries.length === 0 ? (
        <Text type="body">No entries yet.</Text>
      ) : (
        entries.map(entry => (
          <EntryRow
            key={entry.id}
            entry={entry}
            selected={entry.id === selected?.id}
            onSelect={() => setSelectedId(entry.id)}
          />
        ))
      )}
    </VStack>
  );

  const main = (
    <VStack gap={4}>
      <PromptCard prompt={prompt || 'Loading…'} />
      <Composer onSave={save} note={note} />
      {wide && selected ? <EntryDetail entry={selected} /> : null}
    </VStack>
  );

  return (
    <ScrollView
      style={{backgroundColor: tokens.color.backgroundBody}}
      contentContainerStyle={styles.page}>
      <VStack gap={4}>
        {config ? (
          <HStack gap={2} vAlign="center">
            <Image
              source={require('../assets/logo.png')}
              style={styles.logoSmall}
              resizeMode="contain"
              accessibilityLabel="Starlog logo"
            />
            <Heading level={1}>Starlog</Heading>
          </HStack>
        ) : null}
        {config === undefined ? (
          <Text type="body">Loading…</Text>
        ) : config === null ? (
          <SetupScreen onDone={setConfig} />
        ) : wide ? (
          <View style={styles.twoPane}>
            <View style={styles.listPane}>{list}</View>
            <View style={styles.mainPane}>{main}</View>
          </View>
        ) : (
          <VStack gap={4}>
            {main}
            {list}
            {selected ? <EntryDetail entry={selected} /> : null}
          </VStack>
        )}
        {config ? (
          <Button label="Reset setup (forget keys on this device)" onPress={() => void reset()} />
        ) : null}
      </VStack>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: {padding: 20, paddingBottom: 40, flexGrow: 1},
  logo: {width: 96, height: 96},
  logoSmall: {width: 36, height: 36},
  setupColumn: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingTop: 48,
  },
  setupCard: {width: '100%'},
  twoPane: {flexDirection: 'row', gap: 20, alignItems: 'flex-start'},
  listPane: {flex: 2, minWidth: 260},
  mainPane: {flex: 3, minWidth: 320},
});
