// Calendar screen, matching the PWA: month grids with a quiet gold dot
// on days with entries, a reminder dot, today outlined; tapping a day
// jumps into the journal at that date.
import React, {useEffect, useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {Heading, Text, VStack, useAstryx} from '@astryxdesign/react-native';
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
  type StoredConfig,
} from './supabase';

const GOLD = '#c9a227';

export type WeekStart = 'mon' | 'sun';

interface CalendarProps {
  cfg: StoredConfig;
  tenantId: string;
  weekStart: WeekStart;
  onPickDay: (iso: string) => void;
}

export function Calendar({cfg, tenantId, weekStart, onPickDay}: CalendarProps) {
  const {tokens} = useAstryx();
  const today = useMemo(() => new Date(), []);
  const todayIso = toISODate(today);
  const [entryDates, setEntryDates] = useState<Set<string>>(new Set());
  const [reminderDates, setReminderDates] = useState<Set<string>>(new Set());

  const months = useMemo(() => {
    const first = new Date(today.getFullYear(), today.getMonth(), 1);
    return [-2, -1, 0, 1, 2, 3].map(
      n => new Date(first.getFullYear(), first.getMonth() + n, 1),
    );
  }, [today]);

  useEffect(() => {
    const from = months[0];
    const last = months[months.length - 1];
    const to = new Date(last.getFullYear(), last.getMonth() + 1, 0);
    fetchEntryDates(cfg, tenantId, toISODate(from), toISODate(to))
      .then(dates => setEntryDates(new Set(dates)))
      .catch(() => {});
    fetchReminders(
      cfg,
      tenantId,
      addDays(from, -30).toISOString(),
      addDays(to, 1).toISOString(),
    )
      .then(rs => {
        const set = new Set<string>();
        for (const r of rs) {
          const start = new Date(r.remind_at);
          start.setHours(0, 0, 0, 0);
          const end = r.end_at ? new Date(r.end_at) : start;
          end.setHours(0, 0, 0, 0);
          for (
            let d = start;
            d <= end;
            d = addDays(d, 1)
          ) {
            set.add(toISODate(d));
            if (set.size > 400) break;
          }
        }
        setReminderDates(set);
      })
      .catch(() => {});
  }, [cfg, tenantId, months]);

  const order =
    weekStart === 'mon' ? [1, 2, 3, 4, 5, 6, 7] : [7, 1, 2, 3, 4, 5, 6];

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <VStack gap={5}>
        {months.map(monthStart => {
          const monthEnd = new Date(
            monthStart.getFullYear(),
            monthStart.getMonth() + 1,
            0,
          );
          const lead = (isoWeekday(monthStart) - order[0] + 7) % 7;
          const cells: Array<Date | null> = [
            ...Array.from({length: lead}, () => null),
            ...Array.from({length: monthEnd.getDate()}, (_, i) =>
              addDays(monthStart, i),
            ),
          ];
          while (cells.length % 7 !== 0) cells.push(null);
          return (
            <VStack key={toISODate(monthStart)} gap={2}>
              <Heading level={2}>{formatMonth(monthStart)}</Heading>
              <View style={styles.row}>
                {order.map(w => (
                  <View key={w} style={styles.cell}>
                    <Text type="label" color="secondary">
                      {WEEKDAY_SHORT[w - 1]}
                    </Text>
                  </View>
                ))}
              </View>
              {Array.from({length: cells.length / 7}, (_, r) => (
                <View key={r} style={styles.row}>
                  {cells.slice(r * 7, r * 7 + 7).map((d, c) => {
                    if (!d) return <View key={c} style={styles.cell} />;
                    const iso = toISODate(d);
                    const isToday = iso === todayIso;
                    return (
                      <Pressable
                        key={c}
                        style={[
                          styles.cell,
                          styles.dayCell,
                          isToday && {
                            borderColor: tokens.color.accent,
                            borderWidth: 2,
                          },
                        ]}
                        onPress={() => onPickDay(iso)}
                        accessibilityRole="button"
                        accessibilityLabel={iso}>
                        <Text type="body">{String(d.getDate())}</Text>
                        <View style={styles.dots}>
                          {entryDates.has(iso) ? (
                            <View style={[styles.dot, {backgroundColor: GOLD}]} />
                          ) : (
                            <View style={styles.dot} />
                          )}
                          {reminderDates.has(iso) ? (
                            <View
                              style={[
                                styles.dot,
                                {backgroundColor: tokens.color.accent},
                              ]}
                            />
                          ) : null}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </VStack>
          );
        })}
      </VStack>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {padding: 20, paddingBottom: 48},
  row: {flexDirection: 'row'},
  cell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  dayCell: {
    borderRadius: 10,
    paddingVertical: 6,
  },
  dots: {
    flexDirection: 'row',
    gap: 3,
    height: 6,
    marginTop: 2,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
});
