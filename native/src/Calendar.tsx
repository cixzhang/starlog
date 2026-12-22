// Calendar screen, matching the PWA (pwa/src/views/Calendar.tsx):
// months scroll infinitely in both directions; the current month holds
// the foreground, past/future months recede into muted bands. Days
// with entries get a quiet dot, reminders an accent dot (offset when
// both); tapping a day jumps into the journal at that date.
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AppState,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {Banner, Divider, useAstryx} from '@astryxdesign/react-native';
import {
  WEEKDAY_SHORT,
  addDays,
  formatMonth,
  isoWeekday,
  toISODate,
} from './dates';
import {
  fetchEntryDates,
  fetchReminders,
  type JournalReminder,
  type StoredConfig,
} from './supabase';

const INIT_PAST = 2;
const INIT_FUTURE = 3;
const EXTEND_PAST = 3;
const EXTEND_FUTURE = 3;
const EDGE_PX = 900;
const SCROLL_COOLDOWN_MS = 400;

export type WeekStart = 'mon' | 'sun';

interface CalendarProps {
  cfg: StoredConfig;
  tenantId: string;
  weekStart: WeekStart;
  onPickDay: (iso: string) => void;
}

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function Calendar({cfg, tenantId, weekStart, onPickDay}: CalendarProps) {
  const {tokens} = useAstryx();
  const today = useMemo(() => new Date(), []);
  const todayIso = toISODate(today);
  const base = useMemo(
    () => new Date(today.getFullYear(), today.getMonth(), 1),
    [today],
  );
  const weekStartIso = weekStart === 'sun' ? 7 : 1;

  // Start with the full past window so the mount-time recenter lands
  // the current month mid-list with no prepend needed.
  const [past, setPast] = useState(INIT_PAST + EXTEND_PAST);
  const [future, setFuture] = useState(INIT_FUTURE);
  const [dates, setDates] = useState<Set<string> | null>(null);
  const [reminders, setReminders] = useState<Map<string, JournalReminder[]>>(
    new Map(),
  );
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const fetchedRef = useRef<{from: string; to: string} | null>(null);
  const scrollCooldown = useRef(0);
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
  const scrollYRef = useRef(0);
  const viewportHRef = useRef(0);
  const monthLayout = useRef<Map<string, {y: number; height: number}>>(
    new Map(),
  );
  const centeredRef = useRef(false);
  const pendingPrepend = useRef<number | null>(null);

  const months = useMemo(() => {
    const out: Array<{k: number; start: Date; key: string}> = [];
    for (let k = -past; k <= future; k++) {
      const start = new Date(base.getFullYear(), base.getMonth() + k, 1);
      out.push({k, start, key: monthKey(start)});
    }
    return out;
  }, [base, past, future]);

  // Foreground refresh (>10s hidden): invalidate range cache, refetch.
  useEffect(() => {
    let hiddenAt = 0;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background' || state === 'inactive') {
        hiddenAt = Date.now();
        return;
      }
      if (state !== 'active') return;
      if (Date.now() - hiddenAt < 10000) return;
      fetchedRef.current = null;
      setRefreshNonce(n => n + 1);
    });
    return () => sub.remove();
  }, []);

  // Entry dates + reminders for the visible window; refetch on growth.
  useEffect(() => {
    if (months.length === 0) return;
    const first = months[0].start;
    const last = months[months.length - 1].start;
    const from = toISODate(addDays(first, -7));
    const to = toISODate(
      addDays(new Date(last.getFullYear(), last.getMonth() + 1, 0), 7),
    );
    const f = fetchedRef.current;
    if (f && from >= f.from && to <= f.to) return;
    let alive = true;
    (async () => {
      try {
        const [ds, rs] = await Promise.all([
          fetchEntryDates(cfg, tenantId, from, to),
          fetchReminders(cfg, tenantId, from, to),
        ]);
        if (!alive) return;
        fetchedRef.current = {
          from: f ? (from < f.from ? from : f.from) : from,
          to: f ? (to > f.to ? to : f.to) : to,
        };
        setDates(prev => {
          const next = new Set(prev ?? []);
          for (const d of ds) next.add(d);
          return next;
        });
        setReminders(prev => {
          const next = new Map(prev);
          for (const r of rs) {
            const date = toISODate(new Date(r.remind_at));
            const list = next.get(date) ?? [];
            if (!list.some(x => x.id === r.id)) {
              next.set(date, [...list, r]);
            }
          }
          return next;
        });
        setError(null);
      } catch (e) {
        if (alive) {
          fetchedRef.current = null;
          setError(e instanceof Error ? e.message : "Couldn't load.");
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [cfg, tenantId, months, refreshNonce]);

  // Center the current month on first layout; compensate prepends by
  // the added height so the viewport doesn't jump (web does the same
  // with scrollHeight deltas; RN has no scroll anchoring to disable).
  const onMonthLayout = (key: string, y: number, height: number) => {
    monthLayout.current.set(key, {y, height});
    if (!centeredRef.current && key === monthKey(base) && viewportHRef.current > 0) {
      centeredRef.current = true;
      const target = Math.max(0, y + height / 2 - viewportHRef.current / 2);
      scrollRef.current?.scrollTo({y: target, animated: false});
      scrollYRef.current = target;
    }
    if (pendingPrepend.current != null) {
      // Wait until every prepended month has laid out: the previously
      // first month's new y tells us the total added height.
      const anchor = monthLayout.current.get(pendingAnchorKey.current);
      if (anchor && anchor.y > pendingPrepend.current) {
        const delta = anchor.y - pendingPrepend.current;
        pendingPrepend.current = null;
        const target = scrollYRef.current + delta;
        scrollRef.current?.scrollTo({y: target, animated: false});
        scrollYRef.current = target;
      }
    }
  };
  const pendingAnchorKey = useRef('');

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
    scrollYRef.current = contentOffset.y;
    const t = Date.now();
    if (t - scrollCooldown.current < SCROLL_COOLDOWN_MS) return;
    const nearTop = contentOffset.y < EDGE_PX;
    const nearBottom =
      layoutMeasurement.height + contentOffset.y >
      contentSize.height - EDGE_PX;
    if (!nearTop && !nearBottom) return;
    scrollCooldown.current = t;
    if (nearTop) {
      const firstKey = months[0].key;
      const firstLayout = monthLayout.current.get(firstKey);
      if (firstLayout) {
        pendingAnchorKey.current = firstKey;
        pendingPrepend.current = firstLayout.y;
      }
      setPast(p => p + EXTEND_PAST);
    }
    if (nearBottom) setFuture(f => f + EXTEND_FUTURE);
  };

  const dowOrder =
    weekStart === 'sun'
      ? [WEEKDAY_SHORT[6], ...WEEKDAY_SHORT.slice(0, 6)]
      : WEEKDAY_SHORT;

  const cellsFor = (monthStart: Date) => {
    const monthEnd = new Date(
      monthStart.getFullYear(),
      monthStart.getMonth() + 1,
      0,
    );
    const lead = (isoWeekday(monthStart) - weekStartIso + 7) % 7;
    const total = Math.ceil((lead + monthEnd.getDate()) / 7) * 7;
    const first = addDays(monthStart, -lead);
    return Array.from({length: total}, (_, i) => addDays(first, i));
  };

  return (
    <ScrollView
      ref={scrollRef}
      onScroll={onScroll}
      scrollEventThrottle={16}
      onLayout={e => {
        viewportHRef.current = e.nativeEvent.layout.height;
        // Current month may have laid out before the viewport size.
        const cur = monthLayout.current.get(monthKey(base));
        if (!centeredRef.current && cur) {
          centeredRef.current = true;
          const target = Math.max(
            0,
            cur.y + cur.height / 2 - viewportHRef.current / 2,
          );
          scrollRef.current?.scrollTo({y: target, animated: false});
          scrollYRef.current = target;
        }
      }}
      contentContainerStyle={styles.content}>
      {error ? (
        <View style={styles.errorWrap}>
          <Banner status="error" title="Couldn't load." description={error} />
        </View>
      ) : null}
      {months.map(({k, start, key}, i) => {
        const cells = cellsFor(start);
        const muted = k !== 0;
        return (
          <React.Fragment key={key}>
            {i > 0 ? <Divider /> : null}
            <View
              onLayout={e =>
                onMonthLayout(
                  key,
                  e.nativeEvent.layout.y,
                  e.nativeEvent.layout.height,
                )
              }
              style={[
                styles.monthSheet,
                muted && {
                  backgroundColor: tokens.color.backgroundSurface,
                },
              ]}>
              <RNText
                style={[
                  styles.monthTitle,
                  {
                    color: muted
                      ? tokens.color.textSecondary
                      : tokens.color.textPrimary,
                  },
                ]}>
                {formatMonth(start)}
              </RNText>
              <View style={styles.grid}>
                {dowOrder.map(d => (
                  <View key={d} style={styles.dowCell}>
                    <RNText
                      style={[
                        styles.dow,
                        {color: tokens.color.textSecondary},
                      ]}>
                      {d.toUpperCase()}
                    </RNText>
                  </View>
                ))}
                {cells.map(d => {
                  const iso = toISODate(d);
                  const inMonth = d.getMonth() === start.getMonth();
                  // Out-of-month leading cells stay empty: the previous
                  // month is visible right above.
                  if (!inMonth && d < start) {
                    return <View key={iso} style={styles.cell} />;
                  }
                  const hasEntry = dates !== null && dates.has(iso);
                  const dayReminders = reminders.get(iso) ?? [];
                  const hasReminder = dayReminders.length > 0;
                  const isToday = inMonth && iso === todayIso;
                  return (
                    <Pressable
                      key={iso}
                      disabled={!inMonth}
                      onPress={() => onPickDay(iso)}
                      accessibilityRole="button"
                      accessibilityLabel={`${iso}${hasEntry ? ', has entry' : ''}${hasReminder ? `, ${dayReminders.length} reminder${dayReminders.length === 1 ? '' : 's'}` : ''}`}
                      style={[
                        styles.cell,
                        styles.dayCell,
                        !inMonth && styles.cellDim,
                        isToday && {
                          borderColor: tokens.color.accent,
                          borderWidth: 1.5,
                        },
                      ]}>
                      {inMonth ? (
                        <>
                          <RNText
                            style={[
                              styles.dayNum,
                              {
                                color: isToday
                                  ? tokens.color.textPrimary
                                  : tokens.color.textSecondary,
                                fontWeight: isToday ? '700' : '400',
                              },
                            ]}>
                            {String(d.getDate())}
                          </RNText>
                          <View style={styles.dots}>
                            {hasEntry ? (
                              <View
                                style={[
                                  styles.dot,
                                  {
                                    backgroundColor:
                                      tokens.color.textSecondary,
                                  },
                                ]}
                              />
                            ) : !hasReminder ? (
                              <View style={styles.dotEmpty} />
                            ) : null}
                            {hasReminder ? (
                              <View
                                style={[
                                  styles.dot,
                                  hasEntry && styles.dotReminderOffset,
                                  {backgroundColor: tokens.color.accent},
                                ]}
                              />
                            ) : null}
                          </View>
                        </>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </React.Fragment>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingBottom: 72,
  },
  errorWrap: {paddingHorizontal: 20, paddingTop: 12},
  monthSheet: {paddingHorizontal: 20, paddingTop: 20, paddingBottom: 28},
  monthTitle: {fontSize: 24, fontWeight: '600', marginBottom: 12},
  grid: {flexDirection: 'row', flexWrap: 'wrap'},
  dowCell: {width: '14.2857%', alignItems: 'center', paddingVertical: 8},
  dow: {fontSize: 11, fontWeight: '600', letterSpacing: 0.66},
  cell: {width: '14.2857%', aspectRatio: 1},
  dayCell: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: 10,
  },
  cellDim: {opacity: 0.45},
  dayNum: {fontSize: 15},
  dots: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center'},
  dot: {width: 5, height: 5, borderRadius: 2.5},
  dotEmpty: {width: 5, height: 5},
  dotReminderOffset: {marginLeft: 3},
});
