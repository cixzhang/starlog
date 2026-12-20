import React, {useCallback, useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View, useWindowDimensions} from 'react-native';
import {
  Button,
  Card,
  Divider,
  Heading,
  HStack,
  Text,
  TextArea,
  TextInput,
  VStack,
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

// First-launch setup. Keys are stored only on this device (iOS Keychain
// via expo-secure-store) — never in the shipped app or this public repo.
function SetupScreen({onDone}: {onDone: (cfg: StoredConfig) => void}) {
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
    <Card>
      <VStack gap={3}>
        <Heading level={2}>Connect your Starlog</Heading>
        <Text type="body">
          Enter your Supabase project URL and anon key. They are stored only
          on this device, in the iOS Keychain — never in the app bundle.
          Use the anon key, never the service_role key.
        </Text>
        <TextInput
          type="url"
          label="Supabase URL"
          placeholder="https://your-project.supabase.co"
          value={url}
          onChange={setUrl}
        />
        <TextInput
          type="password"
          label="Anon key"
          value={anonKey}
          onChange={setAnonKey}
        />
        {error ? <Text type="body">{error}</Text> : null}
        <Button
          label={busy ? 'Connecting…' : 'Connect'}
          onPress={() => {
            if (!busy) void connect();
          }}
        />
      </VStack>
    </Card>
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
    <ScrollView contentContainerStyle={styles.page}>
      <VStack gap={4}>
        <VStack gap={1}>
          <Heading level={1}>Starlog</Heading>
          <Text type="body">
            {wide
              ? 'Unfolded: entries on the left, today on the right.'
              : 'Folded: one calm column.'}
          </Text>
        </VStack>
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
  page: {padding: 20, paddingBottom: 40},
  twoPane: {flexDirection: 'row', gap: 20, alignItems: 'flex-start'},
  listPane: {flex: 2, minWidth: 260},
  mainPane: {flex: 3, minWidth: 320},
});
