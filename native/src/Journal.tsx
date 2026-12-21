// Journal screen, matching the PWA grid: weekday columns side by side
// (1 on phone, 3 unfolded), week rows aligned across columns under one
// shared vertical scroll, more weeks loading as you scroll either way.
// Sheets carry the entry, prompt/reminder annotations, and — native
// only, by Cindy's choice — a composer in today's sheet.
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  Badge,
  Banner,
  Button,
  Heading,
  HStack,
  Text,
  TextArea,
  VStack,
  useAstryx,
} from '@astryxdesign/react-native';
import {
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

const INITIAL_WEEKS = 3;
const LOAD_WEEKS = 4;

function relativeLabel(k: number): string | null {
  if (k === 0) return 'this week';
  if (k === 1) return 'next week';
  if (k === -1) return 'last week';
  if (k > 1) return `${k} weeks out`;
  return `${-k} weeks ago`;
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
  weekday: number;
  onWeekdayChange: (w: number) => void;
  /** Increment to scroll back to today (header token tap). */
  goTodayNonce: number;
}

export function Journal({
  cfg,
  tenantId,
  jump,
  refreshNonce,
  weekday,
  onWeekdayChange,
  goTodayNonce,
}: JournalProps) {
  const {width, height} = useWindowDimensions();
  const {tokens} = useAstryx();
  const today = useMemo(() => new Date(), []);
  const todayIso = toISODate(today);
  const visibleCols = width >= 700 ? 3 : 1;
  const colW = width / visibleCols;

  const [minK, setMinK] = useState(-INITIAL_WEEKS);
  const [maxK, setMaxK] = useState(INITIAL_WEEKS);
  const [entries, setEntries] = useState<Record<string, JournalEntry>>({});
  const [prompts, setPrompts] = useState<Record<string, JournalPrompt>>({});
  const [reminders, setReminders] = useState<JournalReminder[]>([]);
  const [error, setError] = useState('');
  const fetchedDates = useRef<Set<string>>(new Set());
  const reminderRange = useRef<{from: number; to: number} | null>(null);
  const loadingMore = useRef(false);

  const hRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const vRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const rowOffsets = useRef<Record<number, number>>({});
  const anchored = useRef(false);
  const weekdayRef = useRef(weekday);
  weekdayRef.current = weekday;

  const monday = useMemo(() => mondayOf(today), [today]);
  const dateFor = useCallback(
    (w: number, k: number) => addDays(monday, w - 1 + 7 * k),
    [monday],
  );

  const loadRange = useCallback(
    async (fromK: number, toK: number, force = false) => {
      const dates: string[] = [];
      for (let k = fromK; k <= toK; k++) {
        for (let w = 1; w <= 7; w++) {
          const iso = toISODate(dateFor(w, k));
          if (force || !fetchedDates.current.has(iso)) dates.push(iso);
        }
      }
      const remFrom = addDays(monday, 7 * fromK - 30).getTime();
      const remTo = addDays(monday, 7 * (toK + 1)).getTime();
      const needReminders =
        force ||
        !reminderRange.current ||
        remFrom < reminderRange.current.from ||
        remTo > reminderRange.current.to;
      try {
        const [es, ps, rs] = await Promise.all([
          dates.length
            ? fetchEntriesByDates(cfg, tenantId, dates)
            : Promise.resolve([]),
          dates.length
            ? fetchPromptsByDates(cfg, tenantId, dates)
            : Promise.resolve([]),
          needReminders
            ? fetchReminders(
                cfg,
                tenantId,
                new Date(Math.min(remFrom, reminderRange.current?.from ?? remFrom)).toISOString(),
                new Date(Math.max(remTo, reminderRange.current?.to ?? remTo)).toISOString(),
              )
            : Promise.resolve(null),
        ]);
        dates.forEach(d => fetchedDates.current.add(d));
        if (es.length) {
          setEntries(prev => ({
            ...prev,
            ...Object.fromEntries(es.map(e => [e.entry_date, e])),
          }));
        }
        if (ps.length) {
          setPrompts(prev => ({
            ...prev,
            ...Object.fromEntries(ps.map(p => [p.prompt_date, p])),
          }));
        }
        if (rs) {
          setReminders(rs);
          reminderRange.current = {
            from: Math.min(remFrom, reminderRange.current?.from ?? remFrom),
            to: Math.max(remTo, reminderRange.current?.to ?? remTo),
          };
        }
        setError('');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load entries.');
      }
    },
    [cfg, tenantId, dateFor, monday],
  );

  useEffect(() => {
    void loadRange(minK, maxK);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minK, maxK, loadRange]);

  useEffect(() => {
    if (refreshNonce > 0) {
      fetchedDates.current.clear();
      void loadRange(minK, maxK, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshNonce]);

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

  const offsetForWeekday = useCallback(
    (w: number) => {
      const first = visibleCols === 3 ? w - 2 : w - 1;
      return Math.min(Math.max(first, 0), 7 - visibleCols) * colW;
    },
    [colW, visibleCols],
  );

  const scrollToWeekday = useCallback(
    (w: number, animated = true) => {
      hRef.current?.scrollTo({x: offsetForWeekday(w), animated});
    },
    [offsetForWeekday],
  );

  // Header control / external weekday changes drive the grid.
  const lastWeekdayFromScroll = useRef(weekday);
  useEffect(() => {
    if (weekday !== lastWeekdayFromScroll.current) {
      lastWeekdayFromScroll.current = weekday;
      scrollToWeekday(weekday);
    }
  }, [weekday, scrollToWeekday]);

  const scrollToRow = useCallback((k: number, animated = true) => {
    const y = rowOffsets.current[k];
    if (y != null) {
      vRef.current?.scrollTo({y: Math.max(0, y - 8), animated});
    }
  }, []);

  // Anchor on this week + today's column at first layout.
  const anchor = useCallback(() => {
    if (anchored.current) return;
    if (rowOffsets.current[0] == null) return;
    anchored.current = true;
    scrollToWeekday(isoWeekday(today), false);
    scrollToRow(0, false);
  }, [scrollToRow, scrollToWeekday, today]);

  useEffect(() => {
    if (goTodayNonce > 0) {
      onWeekdayChange(isoWeekday(today));
      scrollToWeekday(isoWeekday(today));
      scrollToRow(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goTodayNonce]);

  useEffect(() => {
    if (!jump) return;
    const d = parseISODate(jump.iso);
    const w = isoWeekday(d);
    const k = Math.round(daysBetween(monday, mondayOf(d)) / 7);
    if (k < minK) setMinK(k);
    if (k > maxK) setMaxK(k);
    onWeekdayChange(w);
    scrollToWeekday(w);
    const t = setTimeout(() => scrollToRow(k), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump]);

  const onHScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const first = Math.round(e.nativeEvent.contentOffset.x / colW);
    const center = Math.min(
      7,
      Math.max(1, first + (visibleCols === 3 ? 2 : 1)),
    );
    lastWeekdayFromScroll.current = center;
    if (center !== weekdayRef.current) onWeekdayChange(center);
  };

  const onVScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (loadingMore.current) return;
    const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
    if (contentOffset.y < 700) {
      loadingMore.current = true;
      setMinK(k => k - LOAD_WEEKS);
      setTimeout(() => {
        loadingMore.current = false;
      }, 600);
    } else if (
      contentSize.height - contentOffset.y - layoutMeasurement.height <
      900
    ) {
      loadingMore.current = true;
      setMaxK(k => k + LOAD_WEEKS);
      setTimeout(() => {
        loadingMore.current = false;
      }, 600);
    }
  };

  const weeks: number[] = [];
  for (let k = minK; k <= maxK; k++) weeks.push(k);

  return (
    <View style={styles.root}>
      {error ? (
        <View style={styles.bannerWrap}>
          <Banner
            status="error"
            title="Couldn't load entries."
            description={error}
          />
        </View>
      ) : null}
      <ScrollView
        ref={hRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={colW}
        decelerationRate="fast"
        onMomentumScrollEnd={onHScrollEnd}
        style={styles.root}>
        <ScrollView
          ref={vRef}
          style={{width: colW * 7}}
          showsVerticalScrollIndicator={false}
          maintainVisibleContentPosition={{minIndexForVisible: 0}}
          scrollEventThrottle={16}
          onScroll={onVScroll}>
          {weeks.map(k => (
            <View
              key={k}
              style={styles.weekRow}
              onLayout={e => {
                rowOffsets.current[k] = e.nativeEvent.layout.y;
                if (k === 0) anchor();
              }}>
              {[1, 2, 3, 4, 5, 6, 7].map(w => {
                const date = dateFor(w, k);
                const iso = toISODate(date);
                return (
                  <View
                    key={w}
                    style={[
                      styles.cell,
                      {
                        width: colW,
                        minHeight: height * 0.2,
                        borderLeftColor: tokens.color.border,
                        borderTopColor: tokens.color.border,
                        backgroundColor:
                          k !== 0
                            ? tokens.color.backgroundSurface
                            : 'transparent',
                      },
                    ]}>
                    <Sheet
                      cfg={cfg}
                      date={date}
                      iso={iso}
                      k={k}
                      todayIso={todayIso}
                      entry={entries[iso]}
                      prompt={prompts[iso]}
                      reminders={remindersByDate[iso] ?? []}
                      onSaved={() => {
                        fetchedDates.current.delete(todayIso);
                        void loadRange(0, 0, true);
                      }}
                      onReminderJump={startIso => {
                        const d = parseISODate(startIso);
                        onWeekdayChange(isoWeekday(d));
                        scrollToWeekday(isoWeekday(d));
                        const kk = Math.round(
                          daysBetween(monday, mondayOf(d)) / 7,
                        );
                        setTimeout(() => scrollToRow(kk), 400);
                      }}
                    />
                  </View>
                );
              })}
            </View>
          ))}
        </ScrollView>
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
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const isToday = iso === todayIso;
  const label = relativeLabel(k);
  const muted = k !== 0;

  return (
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
          <Badge label="TODAY" variant="orange" />
        ) : label ? (
          <Text type="label" color="secondary">
            {label.toUpperCase()}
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
    ? toISODate(
        (() => {
          const d = new Date(r.end_at);
          d.setHours(0, 0, 0, 0);
          return d;
        })(),
      )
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
          <View
            style={[styles.annoDot, {backgroundColor: tokens.color.accent}]}
          />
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
                    daysBetween(parseISODate(startIso), parseISODate(endIso)) +
                    1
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
  bannerWrap: {padding: 16, paddingBottom: 0},
  weekRow: {flexDirection: 'row', alignItems: 'stretch'},
  cell: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
    borderLeftWidth: 1,
    borderTopWidth: 1,
  },
  muted: {opacity: 0.75},
  annoBody: {flex: 1},
  annoDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginTop: 6,
  },
  continuation: {opacity: 0.75},
});
