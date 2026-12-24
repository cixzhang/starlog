// Journal: seven persistent weekday sheets in a horizontal carousel,
// copying the PWA's layout behavior exactly.
//
// Each weekday (Mon..Sun) owns a column; the carousel keeps the current
// weekday at strip index 3 with three buffered columns on each side.
// Swiping animates the strip one column over, then the weekday advances
// and the columns reorder underneath — the new current column lands at
// index 3 with no visual jump, and cycling is infinite in both
// directions. Wide screens (>=768pt, Duo unfolded) show prev/current/
// next with current centered; phone shows current only.
//
// Vertically there is one shared scroll container. Each column renders
// its dates on a fixed 30,000pt canvas with k=0 (this week) anchored at
// 15,000pt, so columns align at k=0 by construction and prepending
// weeks never shifts content. The window starts at ±8 weeks and extends
// by 8 near the rendered content edges.
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  Easing,
  PanResponder,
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
  useInsets,
} from '@astryxdesign/react-native';
import {
  addDays,
  daysBetween,
  formatShort,
  isoWeekday,
  parseISODate,
  toISODate,
} from './dates';
import {Markdown} from './markdown';
import {DecoView} from './decorations';
import {ReminderRadar} from './ReminderRadar';
import {SoundSnippets} from './SoundSnippets';
import {
  fetchDecorations,
  fetchEntriesByDates,
  fetchPromptsByDates,
  fetchReminders,
  fetchScoresByEntryIds,
  saveTodaysEntry,
  type JournalDecoration,
  type JournalEntry,
  type JournalPrompt,
  type JournalReminder,
  type JournalScore,
  type StoredConfig,
} from './supabase';
import {reloadWidgets} from './native';

const CONTAINER_HEIGHT = 30000;
const MIDDLE = CONTAINER_HEIGHT / 2;
const SWIPE_THRESHOLD = 80;
const EDGE_PX = 800;
const HEADER_MARGIN = 80;

export interface WeekdayControls {
  move: (delta: number) => void;
  goToday: () => void;
}

export interface JumpTarget {
  iso: string;
  nonce: number;
}

/** Strip index of weekday w when `current` is centered (index 3). */
function indexInOrder(w: number, current: number): number {
  return (((w - current + 3) % 7) + 7) % 7;
}

function relativeLabel(k: number): string | null {
  if (k === 0) return 'this week';
  if (k === 1) return 'next week';
  if (k === -1) return 'last week';
  if (k === 2 || k === 3) return `${k} weeks out`;
  if (k === -2 || k === -3) return `${-k} weeks ago`;
  return null;
}

interface JournalProps {
  cfg: StoredConfig;
  tenantId: string;
  jump: JumpTarget | null;
  refreshNonce: number;
  weekday: number;
  onWeekdayChange: (w: number) => void;
  weekStart: 1 | 7;
  onControls: (ctl: WeekdayControls | null) => void;
}

export function Journal({
  cfg,
  tenantId,
  jump,
  refreshNonce,
  weekday,
  onWeekdayChange,
  weekStart,
  onControls,
}: JournalProps) {
  const {width: windowWidth, height} = useWindowDimensions();
  const {tokens} = useAstryx();
  const insets = useInsets();
  // App root pads horizontal safe-area insets (Duo right-edge chrome);
  // columns size to the padded width, not the window.
  const width = windowWidth - insets.left - insets.right;
  const isWide = width >= 768;
  const colW = isWide ? width / 3 : width;
  const baseOffset = isWide ? -2 * colW : -3 * colW;

  const [now] = useState(() => new Date());
  const todayIso = toISODate(now);
  const [past, setPast] = useState(8);
  const [future, setFuture] = useState(8);
  const [entries, setEntries] = useState<Record<string, JournalEntry>>({});
  const [prompts, setPrompts] = useState<Record<string, JournalPrompt>>({});
  const [reminders, setReminders] = useState<JournalReminder[]>([]);
  const [decosByDate, setDecosByDate] = useState<
    Record<string, JournalDecoration[]>
  >({});
  const [scoresByEntryId, setScoresByEntryId] = useState<
    Record<string, JournalScore[]>
  >({});
  // Jump highlight flash (web: .sl-sheet-highlight, 1.6s ring, cleared
  // at 1.7s). Applied synchronously in tap callbacks, never effects —
  // except calendar jumps, which arrive as a prop after the tab switch.
  const [highlight, setHighlight] = useState<{
    date: string | null;
    reminderId: string | null;
    nonce: number;
  } | null>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashHighlight = useCallback(
    (h: {date?: string; reminderId?: string}) => {
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
      setHighlight({
        date: h.date ?? null,
        reminderId: h.reminderId ?? null,
        nonce: Date.now(),
      });
      highlightTimer.current = setTimeout(() => setHighlight(null), 1700);
    },
    [],
  );
  // Radar geometry: viewed date + visible reminder dates, recomputed
  // from scroll offset; state only changes when the values change.
  const [viewedIso, setViewedIso] = useState<string | null>(null);
  const [visibleReminderDates, setVisibleReminderDates] = useState<
    Set<string>
  >(new Set());
  const [viewport, setViewport] = useState({width: 0, height: 0});
  const scrollYRef = useRef(MIDDLE - HEADER_MARGIN);
  const rowOffsets = useRef<Map<string, number>>(new Map());
  const [error, setError] = useState('');
  const [heights, setHeights] = useState<Record<string, number>>({});
  const fetchedDates = useRef<Set<string>>(new Set());
  const reminderRange = useRef<{from: number; to: number} | null>(null);
  const vRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const initialized = useRef(false);
  const extendCooldown = useRef(false);
  const weekdayRef = useRef(weekday);
  weekdayRef.current = weekday;

  const dragX = useRef(new Animated.Value(0)).current;
  const animating = useRef(false);
  // Columns are pre-rendered once in fixed weekday order and never
  // reordered in the tree; only their translateX values change. Commit
  // updates every position + the drag reset synchronously, so there is
  // no mismatched frame (the flicker when reorder went through React
  // state while the transform reset was immediate). Only the edge
  // column jumps (off-screen); the rest shift exactly compensating the
  // drag reset.
  const colX = useRef<Record<number, Animated.Value>>({});
  const colWRef = useRef(colW);
  colWRef.current = colW;
  const placeColumns = useCallback((current: number, w: number) => {
    for (let wd = 1; wd <= 7; wd++) {
      if (!colX.current[wd]) {
        colX.current[wd] = new Animated.Value(indexInOrder(wd, current) * w);
      } else {
        colX.current[wd].setValue(indexInOrder(wd, current) * w);
      }
    }
  }, []);
  // Initialize + re-place on fold/unfold (colW change).
  if (Object.keys(colX.current).length === 0) {
    placeColumns(weekday, colW);
  }
  useEffect(() => {
    placeColumns(weekdayRef.current, colW);
  }, [colW, placeColumns]);

  // Anchors: each weekday's date in the current week (per week start).
  const anchors = useMemo(() => {
    const start = addDays(now, -((isoWeekday(now) - weekStart + 7) % 7));
    const arr: Date[] = [];
    for (let w = 1; w <= 7; w++) {
      arr[w] = addDays(start, (w - weekStart + 7) % 7);
    }
    return arr;
  }, [now, weekStart]);


  const datesFor = useCallback(
    (w: number) => {
      const out: Array<{k: number; date: Date; iso: string}> = [];
      for (let k = -past; k <= future; k++) {
        const date = addDays(anchors[w], k * 7);
        out.push({k, date, iso: toISODate(date)});
      }
      return out;
    },
    [anchors, past, future],
  );

  const loadWindow = useCallback(
    async (force = false) => {
      const dates: string[] = [];
      for (let w = 1; w <= 7; w++) {
        for (let k = -past; k <= future; k++) {
          const iso = toISODate(addDays(anchors[w], k * 7));
          if (force || !fetchedDates.current.has(iso)) dates.push(iso);
        }
      }
      const remFrom = addDays(anchors[weekStart], -past * 7 - 30).getTime();
      const remTo = addDays(anchors[weekStart], (future + 1) * 7 + 30).getTime();
      const needReminders =
        force ||
        !reminderRange.current ||
        remFrom < reminderRange.current.from ||
        remTo > reminderRange.current.to;
      try {
        const [es, ps, ds, rs] = await Promise.all([
          dates.length
            ? fetchEntriesByDates(cfg, tenantId, dates)
            : Promise.resolve([]),
          dates.length
            ? fetchPromptsByDates(cfg, tenantId, dates)
            : Promise.resolve([]),
          dates.length
            ? fetchDecorations(cfg, tenantId, dates)
            : Promise.resolve([]),
          needReminders
            ? fetchReminders(
                cfg,
                tenantId,
                new Date(
                  Math.min(remFrom, reminderRange.current?.from ?? remFrom),
                ).toISOString(),
                new Date(
                  Math.max(remTo, reminderRange.current?.to ?? remTo),
                ).toISOString(),
              )
            : Promise.resolve(null),
        ]);
        const scs = await fetchScoresByEntryIds(
          cfg,
          tenantId,
          es.map(e => e.id),
        );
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
        if (ds.length || force) {
          setDecosByDate(prev => {
            const next = force ? {} : {...prev};
            for (const d of ds) {
              const key = d.entry_date ?? '';
              if (!key) continue;
              const list = [...(next[key] ?? [])];
              const idx = list.findIndex(x => x.id === d.id);
              if (idx >= 0) list[idx] = d;
              else list.push(d);
              list.sort((a, b) => a.z - b.z);
              next[key] = list;
            }
            return next;
          });
        }
        if (scs.length || force) {
          setScoresByEntryId(prev => {
            const next = force ? {} : {...prev};
            for (const sc of scs) {
              const list = [...(next[sc.entry_id] ?? [])];
              const idx = list.findIndex(x => x.id === sc.id);
              if (idx >= 0) list[idx] = sc;
              else list.push(sc);
              next[sc.entry_id] = list;
            }
            return next;
          });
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
        dates.forEach(d => fetchedDates.current.delete(d));
        setError(e instanceof Error ? e.message : "Couldn't load.");
      }
    },
    [cfg, tenantId, anchors, past, future, weekStart],
  );

  useEffect(() => {
    void loadWindow();
  }, [loadWindow]);

  useEffect(() => {
    if (refreshNonce > 0) {
      fetchedDates.current.clear();
      reminderRange.current = null;
      void loadWindow(true);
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
    for (const list of Object.values(map)) {
      list.sort((a, b) => +new Date(a.remind_at) - +new Date(b.remind_at));
    }
    return map;
  }, [reminders]);

  // Sheet tops per column: k=0 at MIDDLE, others stacked by measured
  // height (min-height estimate until measured).
  const minSheetH = height * 0.2;
  const topsFor = useCallback(
    (w: number) => {
      const tops: Record<string, number> = {};
      let top = 0;
      for (let k = 0; k <= future; k++) {
        const iso = toISODate(addDays(anchors[w], k * 7));
        tops[iso] = MIDDLE + top;
        top += heights[iso] ?? minSheetH;
      }
      let negTop = 0;
      for (let k = -1; k >= -past; k--) {
        const iso = toISODate(addDays(anchors[w], k * 7));
        negTop -= heights[iso] ?? minSheetH;
        tops[iso] = MIDDLE + negTop;
      }
      return {tops, contentTop: MIDDLE + negTop, contentBottom: MIDDLE + top};
    },
    [anchors, past, future, heights, minSheetH],
  );

  const onSheetLayout = useCallback((iso: string, h: number) => {
    setHeights(prev =>
      Math.abs((prev[iso] ?? 0) - h) < 1 ? prev : {...prev, [iso]: h},
    );
  }, []);

  // Initial scroll: k=0 top-aligned under the header margin.
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const t = setTimeout(() => {
      vRef.current?.scrollTo({y: MIDDLE - HEADER_MARGIN, animated: false});
    }, 50);
    return () => clearTimeout(t);
  }, []);

  // Radar inputs from geometry: the date nearest the viewport center
  // in the active column (dy reference), and reminder dates whose
  // sheet is ≥10% visible (web: IntersectionObserver threshold 0.1).
  const updateRadar = useCallback(
    (scrollY: number) => {
      if (viewport.height <= 0) return;
      const centerY = scrollY + viewport.height / 2;
      const active = topsFor(weekdayRef.current);
      let bestIso: string | null = null;
      let bestDist = Infinity;
      for (const [iso, top] of Object.entries(active.tops)) {
        const h = heights[iso] ?? minSheetH;
        const dist = Math.abs(top + h / 2 - centerY);
        if (dist < bestDist) {
          bestDist = dist;
          bestIso = iso;
        }
      }
      setViewedIso(prev => (prev === bestIso ? prev : bestIso));

      const visible = new Set<string>();
      const seen = new Set<string>();
      for (const r of reminders) {
        const d = new Date(r.remind_at);
        d.setHours(0, 0, 0, 0);
        const iso = toISODate(d);
        if (seen.has(iso)) continue;
        seen.add(iso);
        const w = isoWeekday(d);
        // Column must intersect the viewport horizontally.
        const colLeft = baseOffset + indexInOrder(w, weekdayRef.current) * colW;
        if (colLeft + colW <= 0 || colLeft >= width) continue;
        const {tops} = topsFor(w);
        const top = tops[iso];
        if (top == null) continue;
        const h = heights[iso] ?? minSheetH;
        const overlap =
          Math.min(top + h, scrollY + viewport.height) -
          Math.max(top, scrollY);
        if (overlap >= h * 0.1) visible.add(iso);
      }
      setVisibleReminderDates(prev => {
        if (
          prev.size === visible.size &&
          [...visible].every(v => prev.has(v))
        ) {
          return prev;
        }
        return visible;
      });
    },
    [viewport, topsFor, heights, minSheetH, reminders, baseOffset, colW, width],
  );

  useEffect(() => {
    updateRadar(scrollYRef.current);
  }, [updateRadar, weekday]);

  const onVScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollYRef.current = e.nativeEvent.contentOffset.y;
    updateRadar(e.nativeEvent.contentOffset.y);
    if (extendCooldown.current) return;
    const {contentOffset, layoutMeasurement} = e.nativeEvent;
    const {contentTop, contentBottom} = topsFor(weekdayRef.current);
    if (contentOffset.y < contentTop + EDGE_PX) {
      extendCooldown.current = true;
      setPast(p => p + 8);
      setTimeout(() => {
        extendCooldown.current = false;
      }, 400);
    } else if (
      contentOffset.y + layoutMeasurement.height >
      contentBottom - EDGE_PX
    ) {
      extendCooldown.current = true;
      setFuture(f => f + 8);
      setTimeout(() => {
        extendCooldown.current = false;
      }, 400);
    }
  };

  const commitSwipe = useCallback(
    (dir: 1 | -1) => {
      const prev = weekdayRef.current;
      const next = ((((prev - 1 + dir) % 7) + 7) % 7) + 1;
      // Atomic: positions + drag reset in the same synchronous step.
      placeColumns(next, colWRef.current);
      dragX.setValue(0);
      weekdayRef.current = next;
      onWeekdayChange(next);
      animating.current = false;
    },
    [dragX, onWeekdayChange, placeColumns],
  );

  // Instant weekday switch (goToday, jumps): reposition columns with
  // no strip animation, like the web reorder.
  const switchWeekday = useCallback(
    (w: number) => {
      placeColumns(w, colWRef.current);
      dragX.setValue(0);
      weekdayRef.current = w;
      onWeekdayChange(w);
    },
    [dragX, onWeekdayChange, placeColumns],
  );

  const animateDrag = useCallback(
    (to: number, duration: number, onDone: () => void) => {
      animating.current = true;
      Animated.timing(dragX, {
        toValue: to,
        duration,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(({finished}) => {
        if (finished) onDone();
        else animating.current = false;
      });
    },
    [dragX],
  );

  const move = useCallback(
    (delta: number) => {
      const dir = (delta > 0 ? 1 : -1) as 1 | -1;
      animateDrag(-dir * colW, 200, () => commitSwipe(dir));
    },
    [animateDrag, colW, commitSwipe],
  );

  const goToday = useCallback(() => {
    switchWeekday(isoWeekday(new Date()));
    vRef.current?.scrollTo({y: MIDDLE - HEADER_MARGIN, animated: true});
  }, [switchWeekday]);

  useEffect(() => {
    onControls({move, goToday});
    return () => onControls(null);
  }, [move, goToday, onControls]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_e, g) =>
          Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.4,
        onPanResponderGrant: () => {
          dragX.stopAnimation();
          animating.current = false;
        },
        onPanResponderMove: (_e, g) => {
          dragX.setValue(g.dx);
        },
        onPanResponderRelease: (_e, g) => {
          if (Math.abs(g.dx) > SWIPE_THRESHOLD) {
            const dir = (g.dx < 0 ? 1 : -1) as 1 | -1;
            animateDrag(-dir * colW, 180, () => commitSwipe(dir));
          } else {
            animateDrag(0, 200, () => {
              animating.current = false;
            });
          }
        },
        onPanResponderTerminate: () => {
          animateDrag(0, 200, () => {
            animating.current = false;
          });
        },
      }),
    [dragX, colW, animateDrag, commitSwipe],
  );

  // Calendar jump: switch weekday, extend window to include the date,
  // scroll the shared container to its sheet.
  useEffect(() => {
    if (!jump) return;
    flashHighlight({date: jump.iso});
    const d = parseISODate(jump.iso);
    const w = isoWeekday(d);
    const k = Math.round(daysBetween(anchors[w], d) / 7);
    if (k < 0) setPast(p => Math.max(p, -k + 2));
    if (k > 0) setFuture(f => Math.max(f, k + 2));
    switchWeekday(w);
    const t = setTimeout(() => {
      const {tops} = topsFor(w);
      const y = tops[jump.iso];
      if (y != null) {
        vRef.current?.scrollTo({y: Math.max(0, y - HEADER_MARGIN), animated: true});
      }
    }, 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump]);

  // Radar planet / span-continuation tap: flash only the reminder
  // row, switch weekday, scroll to the row (web scrollIntoView on
  // [data-reminder-id], scroll-margin-top 80).
  const jumpToReminderStart = useCallback(
    (startIso: string, reminderId: string) => {
      flashHighlight({reminderId});
      const d = parseISODate(startIso);
      const w = isoWeekday(d);
      const k = Math.round(daysBetween(anchors[w], d) / 7);
      if (k < 0) setPast(p => Math.max(p, -k + 2));
      if (k > 0) setFuture(f => Math.max(f, k + 2));
      switchWeekday(w);
      setTimeout(() => {
        const {tops} = topsFor(w);
        const y = tops[startIso];
        if (y != null) {
          const rowY = rowOffsets.current.get(`${startIso}:${reminderId}`) ?? 0;
          vRef.current?.scrollTo({
            y: Math.max(0, y + rowY - HEADER_MARGIN),
            animated: true,
          });
        }
      }, 450);
    },
    [anchors, switchWeekday, topsFor, flashHighlight],
  );

  return (
    <View
      style={styles.root}
      {...panResponder.panHandlers}
      onLayout={e =>
        setViewport({
          width: e.nativeEvent.layout.width,
          height: e.nativeEvent.layout.height,
        })
      }>
      {error ? (
        <View style={styles.bannerWrap}>
          <Banner status="error" title="Couldn't load." description={error} />
        </View>
      ) : null}
      <ScrollView
        ref={vRef}
        style={styles.root}
        showsVerticalScrollIndicator={false}
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        scrollEventThrottle={16}
        onScroll={onVScroll}>
        <Animated.View
          style={[
            styles.strip,
            {
              width: colW * 7,
              transform: [{translateX: Animated.add(baseOffset, dragX)}],
            },
          ]}>
          {[1, 2, 3, 4, 5, 6, 7].map(w => {
            const {tops} = topsFor(w);
            return (
              <Animated.View
                key={w}
                style={[
                  styles.column,
                  {
                    width: colW,
                    transform: [{translateX: colX.current[w]}],
                  },
                ]}>
                <View
                  style={[
                    styles.inner,
                    {borderLeftColor: tokens.color.border},
                  ]}>
                  {datesFor(w).map(({k, date, iso}, i) => (
                    <View
                      key={iso}
                      onLayout={e =>
                        onSheetLayout(iso, e.nativeEvent.layout.height)
                      }
                      style={[
                        styles.sheet,
                        {
                          top: tops[iso],
                          minHeight: minSheetH,
                          borderTopColor: tokens.color.border,
                          borderTopWidth: i > 0 ? 1 : 0,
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
                        decorations={decosByDate[iso] ?? []}
                        scores={
                          entries[iso]
                            ? (scoresByEntryId[entries[iso].id] ?? [])
                            : []
                        }
                        highlighted={highlight?.date === iso}
                        highlightedReminderId={
                          highlight?.reminderId ?? null
                        }
                        highlightNonce={highlight?.nonce ?? 0}
                        onRowLayout={(reminderId, y) =>
                          rowOffsets.current.set(`${iso}:${reminderId}`, y)
                        }
                        onSaved={() => {
                          fetchedDates.current.delete(todayIso);
                          void loadWindow(true);
                          reloadWidgets();
                        }}
                        onReminderJump={jumpToReminderStart}
                      />
                    </View>
                  ))}
                </View>
              </Animated.View>
            );
          })}
        </Animated.View>
      </ScrollView>
      <ReminderRadar
        reminders={reminders}
        currentWeekday={weekday}
        viewedIso={viewedIso}
        anchorDate={anchors[weekday]}
        visibleDates={visibleReminderDates}
        viewport={viewport}
        onPlanetTap={jumpToReminderStart}
      />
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
  decorations,
  scores,
  highlighted,
  highlightedReminderId,
  highlightNonce,
  onRowLayout,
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
  decorations: JournalDecoration[];
  scores: JournalScore[];
  highlighted: boolean;
  highlightedReminderId: string | null;
  highlightNonce: number;
  onRowLayout: (reminderId: string, y: number) => void;
  onSaved: () => void;
  onReminderJump: (startIso: string, reminderId: string) => void;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const annoY = useRef(0);
  const isToday = iso === todayIso;
  const label = relativeLabel(k);
  const muted = k !== 0;

  return (
    <VStack gap={2}>
      <View style={styles.highlightWrap}>
        {highlighted ? <HighlightRing key={highlightNonce} /> : null}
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
      </View>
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
        <View
          onLayout={e => {
            annoY.current = e.nativeEvent.layout.y;
          }}>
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
              highlighted={highlightedReminderId === r.id}
              highlightNonce={highlightNonce}
              onRowLayout={y => onRowLayout(r.id, 20 + annoY.current + y)}
              expanded={expandedId === r.id}
              onToggle={() =>
                setExpandedId(expandedId === r.id ? null : r.id)
              }
              onJump={onReminderJump}
            />
          ))}
          </VStack>
        </View>
      ) : null}
      {decorations.map(d => (
        <DecoView key={d.id} d={d} />
      ))}
      <SoundSnippets scores={scores} />
      {isToday ? <Composer cfg={cfg} onSaved={onSaved} /> : null}
    </VStack>
  );
}

function ReminderLine({
  reminder: r,
  iso,
  highlighted,
  highlightNonce,
  onRowLayout,
  expanded,
  onToggle,
  onJump,
}: {
  reminder: JournalReminder;
  iso: string;
  highlighted: boolean;
  highlightNonce: number;
  onRowLayout: (y: number) => void;
  expanded: boolean;
  onToggle: () => void;
  onJump: (startIso: string, reminderId: string) => void;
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
      <View
        style={styles.highlightWrap}
        onLayout={e => onRowLayout(e.nativeEvent.layout.y)}>
        {highlighted ? <HighlightRing key={highlightNonce} /> : null}
        <Pressable
          onPress={() => onJump(startIso, r.id)}
          accessibilityRole="button">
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
      </View>
    );
  }

  return (
    <View
      style={styles.highlightWrap}
      onLayout={e => onRowLayout(e.nativeEvent.layout.y)}>
      {highlighted ? <HighlightRing key={highlightNonce} /> : null}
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
    </View>
  );
}

/**
 * Jump highlight flash: 3px accent outline ring offset 5px outside the
 * item, 1.6s ease-out (transparent → accent 20–60% → transparent),
 * mirroring .sl-sheet-highlight / sl-flash-outline on web.
 */
function HighlightRing() {
  const {tokens} = useAstryx();
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const anim = Animated.sequence([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 320,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
      Animated.delay(640),
      Animated.timing(opacity, {
        toValue: 0,
        duration: 640,
        easing: Easing.out(Easing.ease),
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [opacity]);
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.highlightRing,
        {borderColor: tokens.color.accent, opacity},
      ]}
    />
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
  root: {flex: 1, overflow: 'hidden'},
  bannerWrap: {padding: 16, paddingBottom: 0},
  strip: {flexDirection: 'row', height: CONTAINER_HEIGHT},
  column: {position: 'absolute', top: 0, bottom: 0, left: 0},
  inner: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    height: CONTAINER_HEIGHT,
    borderLeftWidth: 1,
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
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
  highlightWrap: {position: 'relative'},
  highlightRing: {
    position: 'absolute',
    top: -5,
    left: -5,
    right: -5,
    bottom: -5,
    borderWidth: 3,
    borderRadius: 10,
    zIndex: 1,
  },
});
