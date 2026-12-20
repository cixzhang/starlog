import React, {useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View, useWindowDimensions} from 'react-native';
import {
  Button,
  Card,
  Divider,
  Heading,
  HStack,
  Text,
  TextArea,
  VStack,
} from '@astryxdesign/react-native';
import {seedEntries, todaysPrompt as mockPrompt, type Entry} from './data';
import {
  fetchRecentEntries,
  fetchTodaysPrompt,
  isConfigured,
  saveTodaysEntry,
} from './supabase';

// iPhone Duo: folded outer display is phone-width; unfolded inner display is
// tablet-width. 700pt is the two-pane breakpoint (list + composer/detail).
const WIDE_BREAKPOINT = 700;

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
        <Heading level={3}>{entry.prompt}</Heading>
        <Divider />
        <Text type="body">{entry.body}</Text>
      </VStack>
    </Card>
  );
}

export function App() {
  const {width} = useWindowDimensions();
  const wide = width >= WIDE_BREAKPOINT;
  const [entries, setEntries] = useState<Entry[]>(seedEntries);
  const [selectedId, setSelectedId] = useState<string>(seedEntries[0].id);
  const [prompt, setPrompt] = useState(mockPrompt);
  const [note, setNote] = useState(
    isConfigured()
      ? 'Connected via env config — saving writes to Starlog.'
      : 'Mock data — set EXPO_PUBLIC_SUPABASE_* env vars to connect.',
  );
  const selected = entries.find(e => e.id === selectedId) ?? entries[0];

  useEffect(() => {
    if (!isConfigured()) return;
    (async () => {
      try {
        const [p, recent] = await Promise.all([
          fetchTodaysPrompt(),
          fetchRecentEntries(),
        ]);
        if (p) setPrompt(p);
        if (recent.length) {
          setEntries(recent);
          setSelectedId(recent[0].id);
        }
      } catch {
        setNote('Could not reach Starlog — showing mock data.');
      }
    })();
  }, []);

  const save = (body: string) => {
    const entry: Entry = {
      id: `local-${Date.now()}`,
      date: 'Today',
      prompt,
      body,
    };
    setEntries(prev => [entry, ...prev]);
    setSelectedId(entry.id);
    if (isConfigured()) {
      saveTodaysEntry(body)
        .then(() => setNote('Saved to Starlog.'))
        .catch(() =>
          setNote('Save to Starlog failed (RLS?) — kept locally only.'),
        );
    }
  };

  const list = (
    <VStack gap={3}>
      <Heading level={2}>Recent entries</Heading>
      {entries.map(entry => (
        <EntryRow
          key={entry.id}
          entry={entry}
          selected={entry.id === selected?.id}
          onSelect={() => setSelectedId(entry.id)}
        />
      ))}
    </VStack>
  );

  const main = (
    <VStack gap={4}>
      <PromptCard prompt={prompt} />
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
        {wide ? (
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
