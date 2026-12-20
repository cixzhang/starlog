// Journal screen, matching the PWA: swipe between weekday sheets, each
// a vertical timeline of that weekday (past above, future below, this
// week anchored). Sheets carry the entry, prompt/reminder annotations,
// and — native-only, by Cindy's choice — a composer in today's sheet.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  Banner,
  Button,
  Divider,
  Heading,
  HStack,
  Text,
  TextArea,
  VStack,
  useAstryx,
} from '@astryxdesign/react-native';
import {
  WEEKDAY_SHORT,
  addDays,
  daysBetween,
  formatShort,
  isoWeekday,
  mondayOf,
  parseISODate,
  toISODate,
} from './dates';
import {Markdown} from './markdown';
import {
  fetchEntriesByDates,
  fetchPromptsByDates,
  fetchReminders,
  saveTodaysEntry,
  type JournalEntry,
  type JournalPrompt,
  type JournalReminder,
  type StoredConfig,
} from './supabase';

const WEEKS = [-3, -2, -1, 0, 1, 2, 3];

function relativeLabel(k: number): string | null {
  if (k === 0) return 'this week';
  if (k === 1) return 'next week';
  if (k === -1) return 'last week';
  if (k === 2 || k === 3) return `${k} weeks out`;
  if (k === -2 || k === -3) return `${-k} weeks ago`;
  return null;
}

export interface JumpTarget {
  iso: string;
  nonce: number;
}

interface JournalProps {
  cfg: StoredConfig;
  tenantId: string;
  jump: JumpTarget | null;
  refreshNonce: number;
}

export function Journal({cfg, tenantId, jump, refreshNonce}: JournalProps) {
  const {width} = useWindowDimensions();
  const {tokens} = useAstryx();
  const today = useMemo(() => new Date(), []);
  const todayIso = toISODate(today);
  const [weekday, setWeekday] = useState(() => isoWeekday(today));
  const [entries, setEntries] = useState<Record<string, JournalEntry>>({});
  const [prompts, setPrompts] = useState<Record<string, JournalPrompt>>({});
  const [reminders, setReminders] = useState<JournalReminder[]>([]);
  const [error, setError] = useState('');
  const pagerRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const pageRefs = useRef<Record<number, React.ElementRef<typeof ScrollView> | null>>({});
  const sheetOffsets = useRef<Record<string, number>>({});

  const monday = useMemo(() => mondayOf(today), [today]);
  const dateFor = useCallback(
    (w: number, k: number) => addDays(monday, w - 1 + 7 * k),
    [monday],
  );
  const allDates = useMemo(() => {
    const dates: string[] = [];
    for (let w = 1; w <= 7; w++) {
      for (const k of WEEKS) dates.push(toISODate(dateFor(w, k)));
    }
    return dates;
  }, [dateFor]);

  const load = useCallback(async () => {
    try {
      const from = addDays(monday, -21 - 30);
      const to = addDays(monday, 21 + 7);
      const [es, ps, rs] = await Promise.all([
        fetchEntriesByDates(cfg, tenantId, allDates),
        fetchPromptsByDates(cfg, tenantId, allDates),
        fetchReminders(cfg, tenantId, from.toISOString(), to.toISOString()),
      ]);
      setEntries(Object.fromEntries(es.map(e => [e.entry_date, e])));
      setPrompts(Object.fromEntries(ps.map(p => [p.prompt_date, p])));
      setReminders(rs);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load entries.');
    }
  }, [cfg, tenantId, allDates, monday]);

  useEffect(() => {
    void load();
  }, [load, refreshNonce]);

  // Reminders keyed by every local date they cover (spans included).
  const remindersByDate = useMemo(() => {
    const map: Record<string, JournalReminder[]> = {};
    for (const r of reminders) {
      const start = new Date(r.remind_at);
      start.setHours(0, 0, 0, 0);
      const end = r.end_at ? new Date(r.end_at) : start;
      end.setHours(0, 0, 0, 0);
      const days = Math.min(daysBetween(start, end), 60);
      for (let i = 0; i <= days; i++) {
        const iso = toISODate(addDays(start, i));
        (map[iso] ??= []).push(r);
      }
    }
    return map;
  }, [reminders]);

  const goToWeekday = useCallback(
    (w: number, animated = true) => {
      setWeekday(w);
      pagerRef.current?.scrollTo({x: (w - 1) * width, animated});
    },
    [width],
  );

  // Calendar jump: switch page, then scroll the sheet into view.
  useEffect(() => {
    if (!jump) return;
    const d = parseISODate(jump.iso);
    const w = isoWeekday(d);
    goToWeekday(w);
    const t = setTimeout(() => {
      const y = sheetOffsets.current[jump.iso];
      if (y != null) {
        pageRefs.current[w]?.scrollTo({y: Math.max(0, y - 12), animated: true});
      }
    }, 350);
    return () => clearTimeout(t);
  }, [jump, goToWeekday]);

  // Anchor each page on this week's sheet on first layout.
  const anchored = useRef<Set<number>>(new Set());
  const anchorPage = useCallback(
    (w: number) => {
      if (anchored.current.has(w)) return;
      const iso = toISODate(dateFor(w, 0));
      const y = sheetOffsets.current[iso];
      if (y != null) {
        anchored.current.add(w);
        pageRefs.current[w]?.scrollTo({y: Math.max(0, y - 12), animated: false});
      }
    },
    [dateFor],
  );

  return (
    <View style={styles.root}>
      <View style={[styles.strip, {borderBottomColor: tokens.color.border}]}>
        {WEEKDAY_SHORT.map((name, i) => {
          const w = i + 1;
          const active = w === weekday;
          const isToday = w === isoWeekday(today);
          return (
            <Pressable
              key={name}
              style={[
                styles.stripCell,
                active && {backgroundColor: tokens.color.accent},
              ]}
              onPress={() => goToWeekday(w)}
              accessibilityRole="button"
              accessibilityLabel={name}>
              <Text
                type="label"
                color={active ? 'primary' : isToday ? 'primary' : 'secondary'}>
                {name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {error ? (
        <View style={styles.bannerWrap}>
          <Banner status="error" title="Couldn't load entries." description={error} />
        </View>
      ) : null}
      <ScrollView
        ref={pagerRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        contentOffset={{x: (weekday - 1) * width, y: 0}}
        onMomentumScrollEnd={e => {
          const page = Math.round(e.nativeEvent.contentOffset.x / width);
          setWeekday(Math.min(7, Math.max(1, page + 1)));
        }}>
        {[1, 2, 3, 4, 5, 6, 7].map(w => (
          <ScrollView
            key={w}
            ref={r => {
              pageRefs.current[w] = r;
            }}
            style={{width}}
            contentContainerStyle={styles.pageContent}
            showsVerticalScrollIndicator={false}>
            {WEEKS.map((k, i) => {
              const date = dateFor(w, k);
              const iso = toISODate(date);
              return (
                <View
                  key={k}
                  onLayout={e => {
                    sheetOffsets.current[iso] = e.nativeEvent.layout.y;
                    if (k === 0) anchorPage(w);
                  }}>
                  {i > 0 ? <Divider /> : null}
                  <Sheet
                    cfg={cfg}
                    date={date}
                    iso={iso}
                    k={k}
                    todayIso={todayIso}
                    entry={entries[iso]}
                    prompt={prompts[iso]}
                    reminders={remindersByDate[iso] ?? []}
                    onSaved={load}
                    onReminderJump={startIso => {
                      const d = parseISODate(startIso);
                      goToWeekday(isoWeekday(d));
                      setTimeout(() => {
                        const y = sheetOffsets.current[startIso];
                        if (y != null) {
                          pageRefs.current[isoWeekday(d)]?.scrollTo({
                            y: Math.max(0, y - 12),
                            animated: true,
                          });
                        }
                      }, 350);
                    }}
                  />
                </View>
              );
            })}
          </ScrollView>
        ))}
      </ScrollView>
    </View>
  );
}

function Sheet({
  cfg,
  date,
  iso,
  k,
  todayIso,
  entry,
  prompt,
  reminders,
  onSaved,
  onReminderJump,
}: {
  cfg: StoredConfig;
  date: Date;
  iso: string;
  k: number;
  todayIso: string;
  entry?: JournalEntry;
  prompt?: JournalPrompt;
  reminders: JournalReminder[];
  onSaved: () => void;
  onReminderJump: (startIso: string) => void;
}) {
  const {tokens} = useAstryx();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const isToday = iso === todayIso;
  const label = relativeLabel(k);
  const muted = k !== 0;

  return (
    <View style={styles.sheet}>
      <VStack gap={2}>
        <HStack gap={2} vAlign="center">
          <Heading level={2}>
            {`${formatShort(date)}${
              date.getFullYear() !== new Date().getFullYear()
                ? ` ${date.getFullYear()}`
                : ''
            }`}
          </Heading>
          {isToday ? (
            <View style={[styles.todayPill, {backgroundColor: tokens.color.accent}]}>
              <Text type="label">TODAY</Text>
            </View>
          ) : label ? (
            <Text type="label" color="secondary">
              {label}
            </Text>
          ) : null}
        </HStack>
        {isToday && !entry ? (
          <Text type="body" color="secondary">
            {'Nothing here yet.\nAsk your agent to add an entry for today — or write one below.'}
          </Text>
        ) : null}
        {entry ? (
          <View style={muted ? styles.muted : undefined}>
            <Markdown source={entry.body_text} />
          </View>
        ) : null}
        {prompt || reminders.length > 0 ? (
          <VStack gap={1}>
            {prompt ? (
              <HStack gap={2}>
                <Text type="label" color="secondary">
                  PROMPT ·
                </Text>
                <View style={styles.annoBody}>
                  <Text type="body" color="secondary">
                    {prompt.body}
                  </Text>
                </View>
              </HStack>
            ) : null}
            {reminders.map(r => (
              <ReminderLine
                key={r.id}
                reminder={r}
                iso={iso}
                expanded={expandedId === r.id}
                onToggle={() =>
                  setExpandedId(expandedId === r.id ? null : r.id)
                }
                onJump={onReminderJump}
              />
            ))}
          </VStack>
        ) : null}
        {isToday ? <Composer cfg={cfg} onSaved={onSaved} /> : null}
      </VStack>
    </View>
  );
}

function ReminderLine({
  reminder: r,
  iso,
  expanded,
  onToggle,
  onJump,
}: {
  reminder: JournalReminder;
  iso: string;
  expanded: boolean;
  onToggle: () => void;
  onJump: (startIso: string) => void;
}) {
  const {tokens} = useAstryx();
  const startD = new Date(r.remind_at);
  startD.setHours(0, 0, 0, 0);
  const startIso = toISODate(startD);
  const endIso = r.end_at
    ? toISODate((() => {
        const d = new Date(r.end_at);
        d.setHours(0, 0, 0, 0);
        return d;
      })())
    : null;
  const isSpan = endIso != null && endIso !== startIso;
  const isContinuation = isSpan && iso !== startIso;

  if (isContinuation && endIso) {
    const total = daysBetween(parseISODate(startIso), parseISODate(endIso)) + 1;
    const dayN = daysBetween(parseISODate(startIso), parseISODate(iso)) + 1;
    return (
      <Pressable onPress={() => onJump(startIso)} accessibilityRole="button">
        <HStack gap={2}>
          <Text type="label" color="secondary">
            →
          </Text>
          <View style={[styles.annoBody, styles.continuation]}>
            <Text type="body" color="secondary">
              {`${r.title} · day ${dayN} of ${total}`}
            </Text>
          </View>
        </HStack>
      </Pressable>
    );
  }

  return (
    <Pressable
      onPress={r.detail ? onToggle : undefined}
      accessibilityRole={r.detail ? 'button' : undefined}>
      <HStack gap={2}>
        {r.importance === 'high' ? (
          <View style={[styles.annoDot, {backgroundColor: tokens.color.accent}]} />
        ) : (
          <Text type="label" color="secondary">
            {r.urgency === 'high' ? 'IMPORTANT ·' : 'REMINDER ·'}
          </Text>
        )}
        <View style={styles.annoBody}>
          <Text type="body" color="secondary">
            {`${r.title}${
              isSpan && endIso
                ? `  ${startIso.slice(5).replace('-', '/')} → ${endIso
                    .slice(5)
                    .replace('-', '/')} · ${
                    daysBetween(parseISODate(startIso), parseISODate(endIso)) + 1
                  } days`
                : ''
            }`}
          </Text>
          {expanded && r.detail ? (
            <Text type="body" color="secondary">
              {r.detail}
            </Text>
          ) : null}
        </View>
      </HStack>
    </Pressable>
  );
}

function Composer({cfg, onSaved}: {cfg: StoredConfig; onSaved: () => void}) {
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const canSave = draft.trim().length > 0 && !busy;

  const save = async () => {
    setBusy(true);
    setNote('');
    try {
      await saveTodaysEntry(cfg, draft.trim());
      setDraft('');
      setNote('Saved to Starlog.');
      onSaved();
    } catch {
      setNote('Save failed (RLS?) — text kept here only.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <VStack gap={2}>
      <TextArea
        label="Today's entry"
        placeholder="Write a few lines…"
        value={draft}
        onChange={setDraft}
        rows={4}
      />
      <HStack gap={2} vAlign="center">
        <Button
          label="Save entry"
          variant="primary"
          isLoading={busy}
          isDisabled={!canSave}
          onPress={() => {
            if (canSave) void save();
          }}
        />
        {note ? (
          <Text type="label" color="secondary">
            {note}
          </Text>
        ) : null}
      </HStack>
    </VStack>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  strip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  stripCell: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  bannerWrap: {padding: 16, paddingBottom: 0},
  pageContent: {paddingHorizontal: 20, paddingBottom: 48},
  sheet: {paddingVertical: 20},
  muted: {opacity: 0.75},
  todayPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  annoBody: {flex: 1},
  annoDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginTop: 6,
  },
  continuation: {opacity: 0.75},
});
