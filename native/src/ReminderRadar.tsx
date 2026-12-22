// ReminderRadar: ambient overlay showing upcoming reminders as planets
// on the edges of the journal carousel, ported from the PWA
// (pwa/src/components/ReminderRadar.tsx).
//
// Direction model: 2D over the week grid.
//   dx = weekday displacement (reminder weekday − current weekday,
//        normalized to [-3, 3] for the shortest swipe direction)
//   dy = week displacement from the currently viewed date, minus dx,
//        over 7 (positive = future/down)
// dx != 0 → planet on the left/right edge, vertical shift
// clamp(dy*20, ±40) around 50%. dx == 0 → top/bottom edge, centered
// (the sheet's column is centered, so its center x is 50%).
// A planet hides when its date sheet is ≥10% visible; the parent
// computes visibility from scroll offset + sheet geometry and passes
// the visible date set in (web uses IntersectionObserver).
//
// Visual encoding: size 12–24 = soonness, color = urgency (high =
// accent + glow, normal = accent, low = text-disabled stone),
// opacity 0.35–1 and z-index by soonness. Arrow ▲ rotated along the
// (dx, dy) vector. Position/rotation/opacity transition 0.4s ease-out.
import React, {useEffect, useMemo, useRef} from 'react';
import {Animated, Easing, Pressable, StyleSheet, Text as RNText, View} from 'react-native';
import {useAstryx} from '@astryxdesign/react-native';
import {isoWeekday, parseISODate, toISODate} from './dates';
import type {JournalReminder} from './supabase';

const MAX_SIZE = 24;
const MIN_SIZE = 12;
const WINDOW_DAYS = 21; // current week + next two weeks
const EDGE_MARGIN = 8;

interface ReminderRadarProps {
  reminders: JournalReminder[];
  currentWeekday: number;
  /** Date nearest the viewport center in the active column. */
  viewedIso: string | null;
  /** Anchor date for the current week (fallback reference). */
  anchorDate: Date;
  /** Reminder dates whose sheet is ≥10% visible. */
  visibleDates: Set<string>;
  viewport: {width: number; height: number};
  onPlanetTap: (date: string, reminderId: string) => void;
}

interface PlanetData {
  reminder: JournalReminder;
  size: number;
  opacity: number;
  zIndex: number;
  color: string;
  glow: boolean;
  left: number;
  top: number;
  rotation: number;
}

export function ReminderRadar({
  reminders,
  currentWeekday,
  viewedIso,
  anchorDate,
  visibleDates,
  viewport,
  onPlanetTap,
}: ReminderRadarProps) {
  const {tokens} = useAstryx();

  const planets = useMemo<PlanetData[]>(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const refDate = viewedIso ? parseISODate(viewedIso) : anchorDate;
    const out: PlanetData[] = [];
    for (const r of reminders) {
      if (r.status !== 'open') continue;
      const remindDate = new Date(r.remind_at);
      remindDate.setHours(0, 0, 0, 0);
      const daysUntil = Math.round(
        (remindDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
      );
      if (daysUntil < 0 || daysUntil > WINDOW_DAYS) continue;
      const dateIso = toISODate(remindDate);
      if (visibleDates.has(dateIso)) continue;

      const remindWeekday = isoWeekday(remindDate);
      let dx = remindWeekday - currentWeekday;
      if (dx > 3) dx -= 7;
      if (dx < -3) dx += 7;
      const dayDiff =
        (remindDate.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24);
      const dy = (dayDiff - dx) / 7;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;

      let left: number;
      let top: number;
      if (dx !== 0) {
        left =
          dx > 0 ? viewport.width - (EDGE_MARGIN + 24) : EDGE_MARGIN;
        const verticalShift = Math.max(-40, Math.min(40, dy * 20));
        const basePct = 50 + verticalShift;
        const y = (viewport.height * basePct) / 100;
        top = Math.max(
          EDGE_MARGIN,
          Math.min(viewport.height - EDGE_MARGIN, y),
        );
      } else {
        top =
          dy > 0
            ? viewport.height - (EDGE_MARGIN + 24 + 16)
            : EDGE_MARGIN;
        left = viewport.width / 2;
      }

      const soonness = Math.max(0, 1 - daysUntil / WINDOW_DAYS);
      const size = Math.round(MIN_SIZE + soonness * (MAX_SIZE - MIN_SIZE));
      const opacity = 0.35 + soonness * 0.65;
      const zIndex = 1 + Math.round(soonness * 2);
      const color =
        r.urgency === 'low' ? tokens.color.textDisabled : tokens.color.accent;
      const glow = r.urgency === 'high';
      out.push({
        reminder: r,
        size,
        opacity,
        zIndex,
        color,
        glow,
        left,
        top,
        rotation: angle + 90,
      });
    }
    return out;
  }, [
    reminders,
    currentWeekday,
    viewedIso,
    anchorDate,
    visibleDates,
    viewport,
    tokens,
  ]);

  if (planets.length === 0) return null;
  return (
    <View style={styles.container} pointerEvents="box-none">
      {planets.map(p => (
        <Planet
          key={p.reminder.id}
          planet={p}
          onTap={() =>
            onPlanetTap(
              toISODate(new Date(p.reminder.remind_at)),
              p.reminder.id,
            )
          }
        />
      ))}
    </View>
  );
}

function Planet({planet, onTap}: {planet: PlanetData; onTap: () => void}) {
  const anim = useRef({
    left: new Animated.Value(planet.left),
    top: new Animated.Value(planet.top),
    rotation: new Animated.Value(planet.rotation),
    opacity: new Animated.Value(planet.opacity),
  }).current;

  useEffect(() => {
    const timing = (v: Animated.Value, toValue: number) =>
      Animated.timing(v, {
        toValue,
        duration: 400,
        easing: Easing.out(Easing.ease),
        useNativeDriver: false,
      });
    const group = Animated.parallel([
      timing(anim.left, planet.left),
      timing(anim.top, planet.top),
      timing(anim.rotation, planet.rotation),
      timing(anim.opacity, planet.opacity),
    ]);
    group.start();
    return () => group.stop();
  }, [anim, planet.left, planet.top, planet.rotation, planet.opacity]);

  return (
    <Animated.View
      style={[
        styles.planetWrap,
        {
          left: anim.left,
          top: anim.top,
          opacity: anim.opacity,
          zIndex: planet.zIndex,
          transform: [
            {
              rotate: anim.rotation.interpolate({
                inputRange: [-360, 360],
                outputRange: ['-360deg', '360deg'],
              }),
            },
          ],
        },
      ]}>
      <Pressable
        onPress={onTap}
        accessibilityRole="button"
        accessibilityLabel={planet.reminder.title}
        style={styles.planetInner}>
        <RNText style={[styles.arrow, {color: planet.color}]}>▲</RNText>
        <View
          style={{
            width: planet.size,
            height: planet.size,
            borderRadius: planet.size / 2,
            backgroundColor: planet.color,
            shadowColor: planet.glow ? planet.color : 'transparent',
            shadowOpacity: planet.glow ? 0.65 : 0,
            shadowRadius: planet.glow ? 6 : 0,
            shadowOffset: {width: 0, height: 0},
          }}
        />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    zIndex: 5,
  },
  planetWrap: {position: 'absolute'},
  planetInner: {alignItems: 'center', padding: 4},
  arrow: {fontSize: 11, lineHeight: 13, marginBottom: 4},
});
